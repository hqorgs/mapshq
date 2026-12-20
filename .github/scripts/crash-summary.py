"""One line from an Apple crash report (.ips): the abort message and the crashing thread's top frames."""
import json
import sys

raw = open(sys.argv[1], encoding='utf-8').read()
report = json.loads(raw[raw.index('\n') + 1:])
parts = []
for value in (report.get('asi') or {}).values():
    parts.extend(str(line) for line in (value if isinstance(value, list) else [value]))
termination = report.get('termination') or {}
for key in ('indicator', 'details', 'reasons'):
    value = termination.get(key)
    if value:
        parts.extend(str(line) for line in (value if isinstance(value, list) else [value]))
images = report.get('usedImages', [])
thread = next((t for t in report.get('threads', []) if t.get('triggered')), None)
if thread:
    frames = []
    for frame in thread.get('frames', []):
        name = images[frame['imageIndex']].get('name', '?') if frame.get('imageIndex') is not None else '?'
        if name in ('libsystem_kernel.dylib', 'libsystem_pthread.dylib', 'libsystem_c.dylib', 'libc++abi.dylib', 'libobjc.A.dylib', 'CoreFoundation'):
            continue
        frames.append(f"{name}:{frame.get('symbol', '?')}")
        if len(frames) == 8:
            break
    parts.append(' < '.join(frames))
print(' | '.join(parts).replace('\n', ' ')[:1500])
