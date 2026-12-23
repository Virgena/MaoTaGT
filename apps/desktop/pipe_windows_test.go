//go:build windows

package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"testing"
	"time"
)

func TestRpcAndEventsOverPipe(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not on PATH")
	}
	pipe := fmt.Sprintf(`\\.\pipe\maota-test-%d`, os.Getpid())
	script := `
const http = require("http");
const server = http.createServer((req, res) => {
  if (req.url === "/rpc") {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const payload = JSON.parse(body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ result: { echo: payload } }));
    });
    return;
  }
  if (req.url === "/events") {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(":connected\n\n");
    setTimeout(() => res.write('data: {"event":"hello"}\n\n'), 50);
    return;
  }
  res.writeHead(404);
  res.end();
});
server.listen(process.argv[1]);
`
	server := exec.Command(node, "-e", script, pipe)
	if err := server.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = server.Process.Kill()
		_ = server.Wait()
	}()
	deadline := time.Now().Add(5 * time.Second)
	for !pipeReady(pipe) {
		if time.Now().After(deadline) {
			t.Fatal("pipe server did not start")
		}
		time.Sleep(25 * time.Millisecond)
	}

	l := testLauncher(t)
	l.pipe = pipe
	raw, err := l.rpc("app.info", `{"n":1}`)
	if err != nil {
		t.Fatal(err)
	}
	var reply struct {
		Result struct {
			Echo struct {
				Method string         `json:"method"`
				Params map[string]any `json:"params"`
			} `json:"echo"`
		} `json:"result"`
	}
	if err := json.Unmarshal([]byte(raw), &reply); err != nil {
		t.Fatalf("bad reply %q: %v", raw, err)
	}
	if reply.Result.Echo.Method != "app.info" || reply.Result.Echo.Params["n"] != float64(1) {
		t.Fatalf("unexpected echo: %+v", reply)
	}

	events := make(chan string, 1)
	go func() {
		_ = streamEvents(pipe, func() {}, func(data string) {
			select {
			case events <- data:
			default:
			}
		})
	}()
	select {
	case data := <-events:
		if data != `{"event":"hello"}` {
			t.Fatalf("event: %q", data)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("no event arrived")
	}
}
