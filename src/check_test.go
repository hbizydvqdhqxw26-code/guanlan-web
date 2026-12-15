package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCheckRejectsProductionAndBadArgs(t *testing.T) {
	for _, args := range [][]string{
		{}, {"17866", "serve", "29001", "2026-12-15 14:57:00"},
		{"29001", "serve", "17866", "2026-12-15 14:57:00"},
		{"29001", "serve", "29001", "2026-12-15 14:57:00"},
		{"29001", "serve", "29002", "no-time"},
		{"29001", "history-data", "update"}, {"29001", "serve"},
		{"65536", "stats"}, {"127.0.0.1:29000", "stats"}, {"0029000", "stats"},
	} {
		if checkCommand(args) == nil {
			t.Fatalf("accepted %q", args)
		}
	}
}

func TestCheckTransportOnlyCallsLocalInput(t *testing.T) {
	h := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if r.Header.Get("X-Recorded-Host") != "recording.invalid" || r.URL.RequestURI() != "/file?key=x" || string(body) != "test" {
			t.Error("recording request changed")
		}
		w.WriteHeader(503)
	}))
	defer h.Close()
	c := &http.Client{Transport: &localInput{addr: h.Listener.Addr().String()}}
	r, e := c.Post("https://recording.invalid/file?key=x", "text/plain", strings.NewReader("test"))
	if e != nil {
		t.Fatal(e)
	}
	defer r.Body.Close()
	if r.StatusCode != 503 {
		t.Fatal("did not propagate upstream failure")
	}
	h.Close()
	if _, e := c.Get("https://recording.invalid/"); e == nil || !strings.Contains(e.Error(), h.Listener.Addr().String()) {
		t.Fatal("offline route must fail closed", e)
	}
}
