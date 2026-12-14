#!/usr/bin/env python3
"""HTTP CONNECT proxy helper for ssh ProxyCommand.

Usage: connect-proxy.py <host> <port>
Reads HTTPS_PROXY from env, switches its port to 3130 (Tailscale tunnel),
issues CONNECT to host:port, then relays stdin/stdout.
"""
import base64
import os
import select
import socket
import sys
from urllib.parse import urlparse, unquote

def main():
    host, port = sys.argv[1], int(sys.argv[2])
    proxy = urlparse(os.environ["HTTPS_PROXY"])
    proxy_host = proxy.hostname
    proxy_port = 3130
    auth = ""
    if proxy.username:
        creds = f"{unquote(proxy.username)}:{unquote(proxy.password or '')}"
        auth = "Proxy-Authorization: Basic " + base64.b64encode(creds.encode()).decode() + "\r\n"
    sock = socket.create_connection((proxy_host, proxy_port), timeout=30)
    req = f"CONNECT {host}:{port} HTTP/1.1\r\nHost: {host}:{port}\r\n{auth}\r\n"
    sock.sendall(req.encode())
    buf = b""
    while b"\r\n\r\n" not in buf:
        chunk = sock.recv(4096)
        if not chunk:
            sys.exit("proxy closed during CONNECT")
        buf += chunk
    head, _, rest = buf.partition(b"\r\n\r\n")
    status = head.split(b"\r\n", 1)[0].decode(errors="replace")
    if " 200 " not in status:
        sys.exit(f"CONNECT failed: {status}")
    if rest:
        os.write(1, rest)
    sock.setblocking(False)
    stdin_fd = sys.stdin.buffer.fileno()
    os.set_blocking(stdin_fd, False)
    os.set_blocking(1, False)
    to_sock = b""
    to_stdout = b""
    stdin_open = True
    while True:
        readers = [sock] + ([stdin_fd] if stdin_open and len(to_sock) < 262144 else [])
        writers = ([sock] if to_sock else []) + ([1] if to_stdout else [])
        r, w, _ = select.select(readers, writers, [], 60)
        if sock in r:
            data = sock.recv(65536)
            if not data:
                break
            to_stdout += data
        if stdin_open and stdin_fd in r:
            data = os.read(stdin_fd, 65536)
            if not data:
                stdin_open = False
                if not to_sock:
                    try: sock.shutdown(socket.SHUT_WR)
                    except OSError: pass
            else:
                to_sock += data
        if to_sock and sock in w:
            try:
                n = sock.send(to_sock)
                to_sock = to_sock[n:]
                if not to_sock and not stdin_open:
                    try: sock.shutdown(socket.SHUT_WR)
                    except OSError: pass
            except BlockingIOError:
                pass
        if to_stdout and 1 in w:
            try:
                n = os.write(1, to_stdout)
                to_stdout = to_stdout[n:]
            except BlockingIOError:
                pass
    # flush remaining stdout before exit
    os.set_blocking(1, True)
    while to_stdout:
        n = os.write(1, to_stdout)
        to_stdout = to_stdout[n:]
    sock.close()

if __name__ == "__main__":
    main()
