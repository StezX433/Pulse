package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"unicode/utf8"
)

const (
	maxResponseBytes = 256 << 10
	// maxErrorText is how much of an error response becomes part of the task's error.
	maxErrorText = 300
)

type httpInput struct {
	URL     string            `json:"url"`
	Method  string            `json:"method"`
	Headers map[string]string `json:"headers"`
	// Body is sent as JSON.
	Body json.RawMessage `json:"body"`
}

type httpResult struct {
	Status int `json:"status"`
	// Body is the response as JSON if it is valid JSON, and as text otherwise.
	Body any `json:"body"`
}

// HTTP returns a handler that sends an HTTP request. Payloads can come from many places, so it only
// talks to allowed hosts. Otherwise anyone who can create a task could reach services in the private
// network through the worker.
//
// An entry such as "example.com" allows the usual ports, and "localhost:4000" allows only that one.
func HTTP(allowedHosts []string) Handler {
	client := &http.Client{
		// A redirect could lead to a host that is not allowed, or send secret headers to another one.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return func(ctx context.Context, payload json.RawMessage) (any, error) {
		request, err := newRequest(ctx, payload, allowedHosts)
		if err != nil {
			return nil, Permanent(err)
		}
		response, err := client.Do(request)
		if err != nil {
			return nil, err
		}
		defer response.Body.Close()

		body, err := io.ReadAll(io.LimitReader(response.Body, maxResponseBytes+1))
		if err != nil {
			return nil, fmt.Errorf("read response: %w", err)
		}
		if response.StatusCode < 200 || response.StatusCode > 299 {
			return nil, statusError(response, body)
		}
		if len(body) > maxResponseBytes {
			// Trying again would repeat the request, and the response would still be too large.
			return nil, Permanent(fmt.Errorf("the response is larger than %d KB", maxResponseBytes>>10))
		}
		return httpResult{Status: response.StatusCode, Body: decodeBody(body)}, nil
	}
}

func newRequest(ctx context.Context, payload json.RawMessage, allowedHosts []string) (*http.Request, error) {
	var input httpInput
	decoder := json.NewDecoder(bytes.NewReader(payload))
	// A misspelled field should not silently change the request.
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		return nil, fmt.Errorf("invalid payload: %w", err)
	}

	target, err := url.Parse(input.URL)
	if err != nil {
		return nil, fmt.Errorf("invalid url: %w", err)
	}
	if target.Scheme != "http" && target.Scheme != "https" {
		return nil, errors.New("url must start with http:// or https://")
	}
	if !isAllowed(target, allowedHosts) {
		return nil, fmt.Errorf("host %q is not in HTTP_ALLOWED_HOSTS", target.Host)
	}

	var body io.Reader
	if input.Body != nil {
		body = bytes.NewReader(input.Body)
	}
	request, err := http.NewRequestWithContext(ctx, input.Method, input.URL, body)
	if err != nil {
		return nil, err
	}
	request.Header.Set("User-Agent", "Pulse")
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	for name, value := range input.Headers {
		request.Header.Set(name, value)
	}
	return request, nil
}

func isAllowed(target *url.URL, allowedHosts []string) bool {
	host := strings.ToLower(target.Hostname())
	port := target.Port()
	usualPort := map[string]string{"http": "80", "https": "443"}[target.Scheme]
	return slices.ContainsFunc(allowedHosts, func(allowed string) bool {
		allowed = strings.ToLower(allowed)
		if allowed == host {
			return port == "" || port == usualPort
		}
		return port != "" && allowed == net.JoinHostPort(host, port)
	})
}

// statusError decides whether trying again could help: yes if the server had a problem or was too busy,
// and no if it refused the request itself.
func statusError(response *http.Response, body []byte) error {
	text := strings.ToValidUTF8(string(body[:min(len(body), maxErrorText)]), "")
	err := fmt.Errorf("the server answered %s: %s", response.Status, strings.TrimSpace(text))
	if location := response.Header.Get("Location"); location != "" {
		err = fmt.Errorf("the server answered %s: use %s instead", response.Status, location)
	}
	switch code := response.StatusCode; {
	case code >= 500, code == http.StatusRequestTimeout, code == http.StatusTooManyRequests:
		return err
	default:
		return Permanent(err)
	}
}

func decodeBody(body []byte) any {
	if json.Valid(body) {
		return json.RawMessage(body)
	}
	if !utf8.Valid(body) {
		return nil
	}
	return string(body)
}
