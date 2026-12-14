#!/usr/bin/env python3
import socket, struct, sys
pw = open('/srv/minecraft/cam/rcon.pass').read().strip()
def pkt(i, t, body):
    b = body.encode() + b'\x00\x00'
    return struct.pack('<iii', len(b) + 8, i, t) + b
def recv(s):
    hdr = s.recv(4)
    if len(hdr) < 4: return None
    ln = struct.unpack('<i', hdr)[0]
    data = b''
    while len(data) < ln:
        chunk = s.recv(ln - len(data))
        if not chunk: break
        data += chunk
    return data[8:-2].decode(errors='replace')
s = socket.create_connection(('127.0.0.1', 25575), timeout=10)
s.sendall(pkt(1, 3, pw)); recv(s)
for cmd in sys.argv[1:]:
    s.sendall(pkt(2, 2, cmd))
    print(cmd, '=>', recv(s))
s.close()
