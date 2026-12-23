//go:build windows

package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"golang.org/x/sys/windows"
)

const pipeOpenTimeout = 2 * time.Second

func openPipe(path string) (*os.File, error) {
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	deadline := time.Now().Add(pipeOpenTimeout)
	for {
		handle, err := windows.CreateFile(
			name,
			windows.GENERIC_READ|windows.GENERIC_WRITE,
			0,
			nil,
			windows.OPEN_EXISTING,
			0,
			0,
		)
		if err == nil {
			return os.NewFile(uintptr(handle), path), nil
		}
		if err != windows.ERROR_PIPE_BUSY && err != windows.ERROR_FILE_NOT_FOUND {
			return nil, err
		}
		if time.Now().After(deadline) {
			return nil, err
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func pipeReady(path string) bool {
	file, err := openPipe(path)
	if err != nil {
		return false
	}
	_ = file.Close()
	return true
}

func (l *launcher) rpc(method, params string) (string, error) {
	if strings.TrimSpace(params) == "" {
		params = "{}"
	}
	body, err := json.Marshal(map[string]json.RawMessage{
		"method": json.RawMessage(strconvJSON(method)),
		"params": json.RawMessage(params),
	})
	if err != nil {
		return "", err
	}
	file, err := openPipe(l.pipe)
	if err != nil {
		return "", err
	}
	defer file.Close()
	header := fmt.Sprintf(
		"POST /rpc HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: %d\r\nConnection: close\r\n\r\n",
		len(body),
	)
	if _, err := file.Write([]byte(header)); err != nil {
		return "", err
	}
	if _, err := file.Write(body); err != nil {
		return "", err
	}
	response, err := http.ReadResponse(bufio.NewReader(file), &http.Request{Method: http.MethodPost})
	if err != nil {
		return "", err
	}
	defer response.Body.Close()
	reply, err := io.ReadAll(response.Body)
	if err != nil {
		return "", err
	}
	return string(reply), nil
}

func strconvJSON(value string) string {
	encoded, _ := json.Marshal(value)
	return string(encoded)
}

func streamEvents(path string, onOpen func(), onEvent func(string)) error {
	file, err := openPipe(path)
	if err != nil {
		return err
	}
	defer file.Close()
	request := "GET /events HTTP/1.1\r\nHost: localhost\r\nAccept: text/event-stream\r\nConnection: keep-alive\r\n\r\n"
	if _, err := file.Write([]byte(request)); err != nil {
		return err
	}
	response, err := http.ReadResponse(bufio.NewReader(file), &http.Request{Method: http.MethodGet})
	if err != nil {
		return err
	}
	defer response.Body.Close()
	onOpen()
	scanner := bufio.NewScanner(response.Body)
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, "data: ") {
			onEvent(strings.TrimPrefix(line, "data: "))
		}
	}
	return scanner.Err()
}
