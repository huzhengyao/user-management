"""Opt-in Linux probe using an isolated dsh home; never points at the live workbench.
Pass an initialized /tmp/um-native-home.* directory with this plugin installed.
Uses a local mock model and a fake key; never calls a paid model service.
"""
import argparse, http.cookiejar, json, os, pathlib, secrets, socket, ssl, subprocess, threading, time, urllib.request, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

parser = argparse.ArgumentParser()
parser.add_argument("home")
args = parser.parse_args()
home = pathlib.Path(args.home).resolve()
assert str(home).startswith("/tmp/um-native-home."), "Only an isolated test home is allowed"

def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]

port, gateway_port = free_port(), free_port()
patch = home / "profiles/web/cordis.patch.yml"
patch.write_text(json.dumps([{"id": "user-management", "config": {
    "listenHost": "127.0.0.1", "port": gateway_port, "autoActivate": True,
    "sites": [{"hosts": ["localhost", "127.0.0.1"]}],
}}]))
workspace = home / "workspace"
workspace.mkdir(exist_ok=True)
env = {k: v for k, v in os.environ.items() if not any(x in k.upper() for x in ("API_KEY", "TOKEN", "SECRET"))}
env.update(DSH_HOME=str(home), HOME=str(home), PATH="/home/huzhengyao/tools/node-v24.24.0-linux-x64/bin:" + env.get("PATH", ""))
# The real runtime calls only this loopback mock, using a non-working fake key.
class Model(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass
    def do_POST(self):
        self.rfile.read(int(self.headers['Content-Length']))
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        events = [
            {'type':'message_start','message':{'id':'mock','model':'deepseek-v4-flash','usage':{'input_tokens':10,'output_tokens':0}}},
            {'type':'content_block_start','index':0,'content_block':{'type':'text','text':''}},
            {'type':'content_block_delta','index':0,'delta':{'type':'text_delta','text':'Local test reply.'}},
            {'type':'content_block_stop','index':0},
            {'type':'message_delta','delta':{'stop_reason':'end_turn'},'usage':{'output_tokens':5}},
            {'type':'message_stop'},
        ]
        for event in events:
            self.wfile.write((f"event: {event['type']}\ndata: {json.dumps(event)}\n\n").encode())
            self.wfile.flush()
model = ThreadingHTTPServer(('127.0.0.1', 0), Model)
threading.Thread(target=model.serve_forever, daemon=True).start()
env.update(DEEPSEEK_API_KEY='local-test-fake-key', DEEPSEEK_BASE_URL=f'http://127.0.0.1:{model.server_port}')
base = f"https://127.0.0.1:{gateway_port}"
log = home / "native-probe.log"

def browser():
    return urllib.request.build_opener(urllib.request.HTTPSHandler(context=ssl._create_unverified_context()), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

def post(client, path, body):
    request = urllib.request.Request(base + path, json.dumps(body).encode(), headers={"Content-Type": "application/json", "Origin": base})
    with client.open(request, timeout=20) as response:
        return json.load(response)

def rpc(client, method, request):
    result = post(client, "/api/" + method, {"type": "client-request", "rpcId": str(uuid.uuid4()), "method": method, "payload": {"args": {"request": request}}})
    if not result["result"]["ok"]:
        raise RuntimeError(json.dumps(result["result"]["error"]))
    return result["result"]["value"]

def start():
    handle = log.open("a")
    process = subprocess.Popen(["dsh", "web", "--no-open", "--host", "127.0.0.1", "--port", str(port)], env=env, cwd=workspace, stdout=handle, stderr=handle)
    try:
        for attempt in range(60):
            if process.poll() is not None:
                raise RuntimeError("Isolated host exited; inspect private native-probe.log")
            try:
                browser().open(base + "/login", timeout=1).close()
                return process, handle
            except Exception:
                time.sleep(0.5)
        raise RuntimeError("Isolated host did not become ready")
    except Exception:
        process.terminate(); process.wait(timeout=30); handle.close(); raise

def stop(process, handle):
    process.terminate()
    try:
        process.wait(timeout=45)
    except subprocess.TimeoutExpired:
        process.kill(); process.wait()
    handle.close()

process, handle = start()
try:
    clients = [browser(), browser()]
    password = secrets.token_urlsafe(16)
    for client, name in zip(clients, ["alice", "bob"]):
        post(client, "/user-management/api/register", {"username": name, "password": password})
        post(client, "/user-management/api/login", {"username": name, "password": password})
        # Establish the gateway's internal cookie; no Host token is passed to the browser.
        client.open(base + "/", timeout=10).close()
    session_id = rpc(clients[0], "session/create", {"cwd": str(workspace)})["sessionId"]
    for client, name in zip(clients, ["alice", "bob"]):
        rpc(client, "session/prompt", {"sessionId": session_id, "requestId": str(uuid.uuid4()), "mode": "queue", "content": [{"type": "text", "text": "Attribution test from " + name}]})
    time.sleep(3)
    page = rpc(clients[0], "session/events", {"address": {"kind": "session", "sessionId": session_id}, "maxMessages": 100})
    serialized = json.dumps(page)
    assert '"username": "alice"' in serialized, "Alice principal missing from native history"
    assert '"username": "bob"' in serialized, "Bob principal missing from native history"
    (home / "verified-session.txt").write_text(session_id)
    print("PASS: real Gateway accepted Alice and Bob into the same session with durable principals")
finally:
    stop(process, handle)
process, handle = start()
try:
    client = browser()
    post(client, "/user-management/api/login", {"username": "alice", "password": password})
    client.open(base + "/", timeout=10).close()
    page = rpc(client, "session/events", {"address": {"kind": "session", "sessionId": session_id}, "maxMessages": 100})
    serialized = json.dumps(page)
    assert '"username": "alice"' in serialized and '"username": "bob"' in serialized
    print("PASS: both sender identities survive a real host restart")
finally:
    stop(process, handle)

model.shutdown()
model.server_close()
