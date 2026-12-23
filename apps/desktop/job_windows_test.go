//go:build windows

package main

import (
	"os/exec"
	"testing"
	"time"
)

func TestJobKillsChildrenWhenClosed(t *testing.T) {
	job, err := newKillOnCloseJob()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("cmd", "/c", "ping", "-n", "20", "127.0.0.1")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	if err := job.assign(cmd.Process.Pid); err != nil {
		t.Fatal(err)
	}
	time.Sleep(150 * time.Millisecond)
	job.close()
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		_ = cmd.Process.Kill()
		t.Fatal("closing the job did not kill the process tree")
	}
}
