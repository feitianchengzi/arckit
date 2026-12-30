// Package mcp is the Streamable HTTP adapter for the customer support use cases.
package mcp

import (
	"bytes"
	"context"
	"errors"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
	"io"
	"log"
	"net/http"
	"strings"
	"time"
	app "todo/application/support"
	domain "todo/domain/support"
)

type scopeKey struct{}
type requestContextKey struct{}

// WithScope may only be used after authenticating a customer. Raw HTTP headers
// are never interpreted as identity by this transport.
func WithScope(ctx context.Context, scope domain.CustomerScope) context.Context {
	return context.WithValue(ctx, scopeKey{}, scope)
}
func requestScope(ctx context.Context) (domain.CustomerScope, bool) {
	s, ok := ctx.Value(scopeKey{}).(domain.CustomerScope)
	return s, ok && s.Validate() == nil
}

type Config struct {
	Enabled        bool
	Service        app.Service
	Timeout        time.Duration
	MaxBytes       int64
	MaxConcurrent  int
	AllowedOrigins []string
}

func NewServer(cfg Config) http.Handler {
	if !cfg.Enabled {
		return http.NotFoundHandler()
	}
	if cfg.Timeout <= 0 {
		cfg.Timeout = 120 * time.Second
	}
	if cfg.MaxBytes <= 0 {
		cfg.MaxBytes = 65536
	}
	if cfg.MaxConcurrent <= 0 {
		cfg.MaxConcurrent = 32
	}
	server := sdk.NewServer(&sdk.Implementation{Name: "workshop-feedback-mcp", Version: "1.0.0"}, nil)
	addTool(server, "product_consult", "Consult this product using configured knowledge. Persists customer conversation, never creates a feedback ticket.", cfg.Timeout, cfg.Service.Consult)
	addTool(server, "feedback_draft", "Prepare an immutable feedback draft for customer review. No ticket is created. A changed payload requires a new client_request_id.", cfg.Timeout, cfg.Service.Prepare)
	addTool(server, "feedback_confirm_submit", "Submit the exact draft only after explicit customer confirmation. Reusing the same draft replays the ticket.", cfg.Timeout, cfg.Service.Submit)
	addTool(server, "feedback_query", "Read only the authenticated customer's feedback, optionally by feedback_id. Page size is at most 50.", cfg.Timeout, cfg.Service.Query)
	transport := sdk.NewStreamableHTTPHandler(func(*http.Request) *sdk.Server { return server }, &sdk.StreamableHTTPOptions{JSONResponse: true, Stateless: true})
	slots := make(chan struct{}, cfg.MaxConcurrent)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if _, ok := requestScope(r.Context()); !ok {
			http.Error(w, "authenticated feedback session required", 401)
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" {
			allowed := false
			for _, value := range cfg.AllowedOrigins {
				if origin == value {
					allowed = true
					break
				}
			}
			if !allowed {
				http.Error(w, "origin not allowed", 403)
				return
			}
		}
		if r.Method != "POST" {
			w.Header().Set("Allow", "POST")
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		default:
			w.Header().Set("Retry-After", "1")
			http.Error(w, "capacity exceeded", 429)
			return
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, cfg.MaxBytes))
		if err != nil {
			http.Error(w, "request body too large or unreadable", 413)
			return
		}
		r.Body = io.NopCloser(bytes.NewReader(body))
		ctx := context.WithValue(r.Context(), requestContextKey{}, r.Context())
		transport.ServeHTTP(w, r.WithContext(ctx))
	})
}
func addTool[In, Out any](server *sdk.Server, name, description string, timeout time.Duration, call func(context.Context, domain.CustomerScope, In) (Out, error)) {
	sdk.AddTool(server, &sdk.Tool{Name: name, Description: description}, func(ctx context.Context, _ *sdk.CallToolRequest, in In) (*sdk.CallToolResult, map[string]any, error) {
		scope, ok := requestScope(ctx)
		if !ok {
			return nil, nil, domain.ErrInvalid
		}
		// The SDK detaches JSON-RPC contexts. Preserve transport cancellation through
		// an explicit value, and enforce execution deadlines inside the tool itself.
		ctx, cancel := context.WithTimeout(ctx, timeout)
		defer cancel()
		if parent, ok := ctx.Value(requestContextKey{}).(context.Context); ok {
			stop := context.AfterFunc(parent, cancel)
			defer stop()
		}
		start := time.Now()
		out, err := call(ctx, scope, in)
		code := "ok"
		if err != nil {
			code = errorCode(err)
		}
		log.Printf("[support-mcp] tool=%s result=%s duration_ms=%d", name, code, time.Since(start).Milliseconds())
		if err != nil {
			return nil, nil, errors.New(code)
		}
		return nil, map[string]any{"data": out}, nil
	})
}
func errorCode(err error) string {
	for _, entry := range []struct {
		target error
		code   string
	}{{context.DeadlineExceeded, "timeout"}, {context.Canceled, "cancelled"}, {domain.ErrInvalid, "invalid_request"}, {domain.ErrNotFound, "not_found"}, {domain.ErrConflict, "conflict"}, {domain.ErrExpired, "draft_expired"}, {domain.ErrUnavailable, "support_unavailable"}} {
		if errors.Is(err, entry.target) {
			return entry.code
		}
	}
	return "internal_error"
}

// ParseOrigins accepts exact origins only, never wildcard matching.
func ParseOrigins(value string) []string {
	var out []string
	for _, v := range strings.Split(value, ",") {
		if v = strings.TrimSpace(v); v != "" && v != "*" {
			out = append(out, v)
		}
	}
	return out
}
