package handler

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestHTTPSendsRequest(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		fmt.Fprintf(w, `{"got": %q}`, strings.Join([]string{
			r.Method, r.URL.Path, r.Header.Get("Content-Type"), r.Header.Get("Idempotency-Key"), string(body),
		}, " "))
	}))
	defer server.Close()

	payload := fmt.Sprintf(`{"url": "%s/orders", "method": "POST", "body": {"id": 1},
		"headers": {"Idempotency-Key": "abc"}}`, server.URL)
	registry := Registry{"http": HTTP([]string{"other", hostOf(server)})}
	result, err := registry.Run(t.Context(), "http", json.RawMessage(payload))
	if err != nil {
		t.Fatal(err)
	}
	want := `{"status":200,"body":{"got":"POST /orders application/json abc {\"id\": 1}"}}`
	if string(result) != want {
		t.Errorf("got  %s\nwant %s", result, want)
	}
}

func TestHTTPHandlesResponses(t *testing.T) {
	tests := []struct {
		name      string
		status    int
		body      string
		want      string
		permanent bool
	}{
		{name: "text", status: 200, body: "ok", want: `{"status":200,"body":"ok"}`},
		{name: "empty", status: 204, want: `{"status":204,"body":""}`},
		{name: "binary", status: 200, body: "\xff\xfe", want: `{"status":200,"body":null}`},
		{name: "too large", status: 200, body: strings.Repeat("x", maxResponseBytes+1),
			want: "the response is larger than 256 KB", permanent: true},
		{name: "server error", status: 503, body: "busy\n",
			want: "the server answered 503 Service Unavailable: busy"},
		{name: "rate limit", status: 429, want: "the server answered 429 Too Many Requests: "},
		{name: "refused", status: 422, body: "bad id",
			want: "the server answered 422 Unprocessable Entity: bad id", permanent: true},
		{name: "redirect", status: 302,
			want: "the server answered 302 Found: use http://169.254.169.254/ instead", permanent: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			requests := 0
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				requests++
				if test.status == http.StatusFound {
					w.Header().Set("Location", "http://169.254.169.254/")
				}
				w.WriteHeader(test.status)
				io.WriteString(w, test.body)
			}))
			defer server.Close()

			registry := Registry{"http": HTTP([]string{hostOf(server)})}
			payload := fmt.Sprintf(`{"url": %q}`, server.URL)
			result, err := registry.Run(t.Context(), "http", json.RawMessage(payload))
			got := string(result)
			if err != nil {
				got = err.Error()
			}
			if got != test.want || IsPermanent(err) != test.permanent {
				t.Errorf("got %q (permanent: %t), want %q", got, IsPermanent(err), test.want)
			}
			if requests != 1 {
				t.Errorf("the server got %d requests", requests)
			}
		})
	}
}

func TestHTTPAllowsOnlyListedHosts(t *testing.T) {
	allowed := []string{"Example.com", "localhost:4000", "[::1]:4000"}
	tests := map[string]bool{
		"https://example.com/path":         true,
		"https://EXAMPLE.com:443":          true,
		"http://example.com:80":            true,
		"http://localhost:4000":            true,
		"http://[::1]:4000":                true,
		"https://example.com:8443":         false,
		"https://example.com:80":           false,
		"http://localhost":                 false,
		"http://localhost:5432":            false,
		"https://sub.example.com":          false,
		"https://example.com.evil.test":    false,
		"https://example.com@evil.test":    false,
		"https://evil.test/?example.com":   false,
		"http://169.254.169.254/meta-data": false,
	}
	for text, want := range tests {
		target, err := url.Parse(text)
		if err != nil {
			t.Fatal(err)
		}
		if isAllowed(target, allowed) != want {
			t.Errorf("isAllowed(%s) is %t", text, !want)
		}
	}
}

func TestHTTPRejectsInvalidPayloads(t *testing.T) {
	registry := Registry{"http": HTTP(nil)}
	for _, payload := range []string{
		`{}`,
		`{"url": "file:///etc/passwd"}`,
		`{"url": "http://example.com"}`,
		`{"url": "http://example.com", "methd": "POST"}`,
	} {
		if _, err := registry.Run(t.Context(), "http", json.RawMessage(payload)); !IsPermanent(err) {
			t.Errorf("%s: got %v, want a permanent error", payload, err)
		}
	}
}

func hostOf(server *httptest.Server) string {
	return strings.TrimPrefix(server.URL, "http://")
}
