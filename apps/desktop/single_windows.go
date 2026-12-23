//go:build windows

package main

import (
	"encoding/json"
	"log"
	"os"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	singleInstanceMutex = "Local\\MaoTaDesktopInstance"
	wailsSingleClass    = "wails-app-maota-desktop-single-instance-sic"
	wailsSingleWindow   = "wails-app-maota-desktop-single-instance-siw"
	wmCopyData          = 0x004A
	singleInstanceTag   = 1542
)

var (
	singleUser32      = syscall.NewLazyDLL("user32.dll")
	procFindWindowW   = singleUser32.NewProc("FindWindowW")
	procSendMessageW  = singleUser32.NewProc("SendMessageW")
	singleMutexHandle windows.Handle
)

type copyDataStruct struct {
	tag  uintptr
	size uint32
	data uintptr
}

type secondInstanceData struct {
	Args             []string
	WorkingDirectory string
}

/// A second launch must not create another window: it hands its arrival to
/// the instance that already holds the mutex and exits.
func holdSingleInstance(logger *log.Logger) bool {
	name, err := windows.UTF16PtrFromString(singleInstanceMutex)
	if err != nil {
		return true
	}
	handle, err := windows.CreateMutex(nil, false, name)
	if err != nil && err != windows.ERROR_ALREADY_EXISTS {
		if logger != nil {
			logger.Println("single instance:", err)
		}
		return true
	}
	if err == windows.ERROR_ALREADY_EXISTS {
		if handle != 0 {
			_ = windows.CloseHandle(handle)
		}
		notifyRunningInstance(logger)
		return false
	}
	singleMutexHandle = handle
	return true
}

func notifyRunningInstance(logger *log.Logger) {
	workingDir, _ := os.Getwd()
	payload, _ := json.Marshal(secondInstanceData{Args: os.Args[1:], WorkingDirectory: workingDir})
	className, _ := windows.UTF16PtrFromString(wailsSingleClass)
	windowName, _ := windows.UTF16PtrFromString(wailsSingleWindow)
	text, _ := windows.UTF16PtrFromString(string(payload))
	deadline := time.Now().Add(5 * time.Second)
	for {
		hwnd, _, _ := procFindWindowW.Call(uintptr(unsafe.Pointer(className)), uintptr(unsafe.Pointer(windowName)))
		if hwnd != 0 {
			data := copyDataStruct{
				tag:  singleInstanceTag,
				size: uint32(len([]rune(string(payload)))*2 + 1),
				data: uintptr(unsafe.Pointer(text)),
			}
			procSendMessageW.Call(hwnd, wmCopyData, 0, uintptr(unsafe.Pointer(&data)))
			return
		}
		if time.Now().After(deadline) {
			if logger != nil {
				logger.Println("single instance: the running window was not found")
			}
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
}
