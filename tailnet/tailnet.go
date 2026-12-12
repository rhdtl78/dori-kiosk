// Package tailnet runs a userspace Tailscale node inside the kiosk app, so the app reaches its
// feed without the Tailscale app's VPN. The app calls it through a gomobile binding (tailnet.aar).
//
// Only the requests the app sends through Fetch use the node. There is no local listener or
// proxy, so other apps on the device cannot send traffic as this node; the feed authorizes
// answers by the node's tailnet address.
package tailnet

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"tailscale.com/envknob"
	// Android denies apps the netlink socket Go uses to list interfaces; this supplies a fallback,
	// plus DNS without /etc/resolv.conf and Android's CA roots.
	_ "tailscale.com/feature/androidbin"
	"tailscale.com/tsnet"
)

func init() {
	// Tells the control server this node keeps no logs; the uploader itself is left out of the
	// build with the ts_omit_logtail tag (build-aar.sh).
	envknob.SetNoLogsNoSupport()
}

// maxBody caps a response body; the feed's status.json is a few kilobytes.
const maxBody = 4 << 20

// RejectedPrefix starts the WaitUp error when the control server refused the node (for example a
// used or expired key), as opposed to a timeout or a stop: only then is the stored identity useless.
const RejectedPrefix = "tailnet: rejected: "

var errNotStarted = errors.New("tailnet: not started")

var (
	mu     sync.Mutex
	srv    *tsnet.Server
	client *http.Client
)

// Response is an HTTP response read in full.
type Response struct {
	Status int
	Body   []byte
}

// Start brings the node up in the background with its state in dir. authKey is needed only for
// the first login; afterwards the stored node key is used and authKey should be empty. Starting
// a started node does nothing.
func Start(dir, hostname, controlURL, authKey string) error {
	mu.Lock()
	defer mu.Unlock()
	if srv != nil {
		return nil
	}
	s := &tsnet.Server{
		Dir:        dir,
		Hostname:   hostname,
		ControlURL: controlURL,
		AuthKey:    authKey,
		// tsnet's own logs are verbose and can carry login URLs; the app shows state instead.
		Logf:     func(string, ...any) {},
		UserLogf: func(string, ...any) {},
	}
	if err := s.Start(); err != nil {
		s.Close()
		return err
	}
	srv, client = s, s.HTTPClient()
	return nil
}

// Stop shuts the node down; its state stays in dir for the next Start. A WaitUp or Fetch in
// progress returns with an error.
func Stop() {
	mu.Lock()
	s, c := srv, client
	srv, client = nil, nil
	mu.Unlock()
	if s != nil {
		c.CloseIdleConnections()
		s.Close()
	}
}

// WaitUp waits until the node is connected and returns its IPv4 address. An error starting with
// RejectedPrefix means the control server refused the node.
func WaitUp(timeoutMs int) (string, error) {
	s, _ := current()
	if s == nil {
		return "", errNotStarted
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(timeoutMs)*time.Millisecond)
	defer cancel()
	if _, err := s.Up(ctx); err != nil {
		// tsnet reports the backend's error message (a refused login) this way.
		if strings.Contains(err.Error(), "tsnet.Up: backend: ") {
			return "", fmt.Errorf("%s%w", RejectedPrefix, err)
		}
		return "", err
	}
	return ipv4(s), nil
}

// IP returns the node's IPv4 address, or "" when it is stopped or has none yet.
func IP() string {
	s, _ := current()
	if s == nil {
		return ""
	}
	return ipv4(s)
}

// Fetch sends one HTTP request through the node, waiting up to timeoutMs for the node to be up
// and for the whole response.
func Fetch(method, url, contentType string, body []byte, timeoutMs int) (*Response, error) {
	s, c := current()
	if s == nil {
		return nil, errNotStarted
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(timeoutMs)*time.Millisecond)
	defer cancel()
	if _, err := s.Up(ctx); err != nil {
		return nil, err
	}
	var reqBody io.Reader = http.NoBody
	if len(body) > 0 {
		reqBody = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, reqBody)
	if err != nil {
		return nil, err
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	res, err := c.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	b, err := io.ReadAll(io.LimitReader(res.Body, maxBody))
	if err != nil {
		return nil, err
	}
	return &Response{Status: res.StatusCode, Body: b}, nil
}

func ipv4(s *tsnet.Server) string {
	if ip4, _ := s.TailscaleIPs(); ip4.IsValid() {
		return ip4.String()
	}
	return ""
}

func current() (*tsnet.Server, *http.Client) {
	mu.Lock()
	defer mu.Unlock()
	return srv, client
}
