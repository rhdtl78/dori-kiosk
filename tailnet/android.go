//go:build android

package tailnet

// Android denies apps the netlink socket Go uses to list interfaces; this supplies a fallback, plus
// DNS without /etc/resolv.conf and Android's CA roots. Other platforms (a desktop smoke test) don't need it.
import _ "tailscale.com/feature/androidbin"
