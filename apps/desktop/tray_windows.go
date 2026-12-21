//go:build windows

package main

import (
	"errors"
	"log"
	"os"
	"runtime"
	"sync"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

const (
	wmDestroy       = 0x0002
	wmClose         = 0x0010
	wmContextMenu   = 0x007B
	wmNull          = 0x0000
	wmLButtonUp     = 0x0202
	wmLButtonDblClk = 0x0203
	wmRButtonUp     = 0x0205
	wmApp           = 0x8000
	trayMessage     = wmApp + 1

	nimAdd        = 0x00000000
	nimDelete     = 0x00000002
	nimSetVersion = 0x00000004

	nifMessage = 0x00000001
	nifIcon    = 0x00000002
	nifTip     = 0x00000004
	nifShowTip = 0x00000080

	notifyIconVersion4 = 4

	ninSelect    = 0x0400
	ninKeySelect = 0x0401

	cmdShow = 1
	cmdQuit = 2

	mfString       = 0x00000000
	mfSeparator    = 0x00000800
	tpmRightButton = 0x0002
	tpmReturnCmd   = 0x0100

	idiApplication = 32512
)

var (
	procShellNotifyIconW   = shell32.NewProc("Shell_NotifyIconW")
	procExtractIconExW     = shell32.NewProc("ExtractIconExW")
	procGetModuleHandleW   = kernel32.NewProc("GetModuleHandleW")
	procRegisterClassExW   = user32.NewProc("RegisterClassExW")
	procCreateWindowExW    = user32.NewProc("CreateWindowExW")
	procDefWindowProcW     = user32.NewProc("DefWindowProcW")
	procDestroyWindow      = user32.NewProc("DestroyWindow")
	procPostMessageW       = user32.NewProc("PostMessageW")
	procGetMessageW        = user32.NewProc("GetMessageW")
	procTranslateMessage   = user32.NewProc("TranslateMessage")
	procDispatchMessageW   = user32.NewProc("DispatchMessageW")
	procPostQuitMessage    = user32.NewProc("PostQuitMessage")
	procGetCursorPos       = user32.NewProc("GetCursorPos")
	procCreatePopupMenu    = user32.NewProc("CreatePopupMenu")
	procAppendMenuW        = user32.NewProc("AppendMenuW")
	procSetMenuDefaultItem = user32.NewProc("SetMenuDefaultItem")
	procTrackPopupMenuEx   = user32.NewProc("TrackPopupMenuEx")
	procDestroyMenu        = user32.NewProc("DestroyMenu")
	procLoadIconW          = user32.NewProc("LoadIconW")
	procDestroyIcon        = user32.NewProc("DestroyIcon")
)

var (
	shell32  = syscall.NewLazyDLL("shell32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")
)

type notifyIconData struct {
	cbSize           uint32
	hWnd             uintptr
	uID              uint32
	uFlags           uint32
	uCallbackMessage uint32
	hIcon            uintptr
	szTip            [128]uint16
	dwState          uint32
	dwStateMask      uint32
	szInfo           [256]uint16
	uVersion         uint32
	szInfoTitle      [64]uint16
	dwInfoFlags      uint32
	guidItem         [16]byte
	hBalloonIcon     uintptr
}

type wndClassEx struct {
	cbSize        uint32
	style         uint32
	lpfnWndProc   uintptr
	cbClsExtra    int32
	cbWndExtra    int32
	hInstance     uintptr
	hIcon         uintptr
	hCursor       uintptr
	hbrBackground uintptr
	lpszMenuName  *uint16
	lpszClassName *uint16
	hIconSm       uintptr
}

type winMsg struct {
	hwnd     uintptr
	message  uint32
	wParam   uintptr
	lParam   uintptr
	time     uint32
	pt       point
	lPrivate uint32
}

type point struct {
	x int32
	y int32
}

type tray struct {
	show   func()
	quit   func()
	logger *log.Logger

	mu       sync.Mutex
	hwnd     uintptr
	nid      notifyIconData
	icon     uintptr
	owned    bool
	added    bool
	stopped  bool
	finished chan struct{}
}

func newTray(show, quit func(), logger *log.Logger) *tray {
	return &tray{
		show:     show,
		quit:     quit,
		logger:   logger,
		finished: make(chan struct{}),
	}
}

func (t *tray) start() {
	wndProc := syscall.NewCallback(t.windowProc)
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		defer close(t.finished)
		if err := t.create(wndProc); err != nil {
			t.logf("tray window:", err)
			return
		}
		t.add()
		t.loop()
		t.cleanup()
	}()
}

func (t *tray) stop() {
	t.mu.Lock()
	t.stopped = true
	hwnd := t.hwnd
	t.mu.Unlock()
	t.remove()
	if hwnd != 0 {
		procPostMessageW.Call(hwnd, wmClose, 0, 0)
	}
}

func (t *tray) logf(prefix string, err error) {
	if t.logger != nil {
		t.logger.Println(prefix, err)
	}
}

func (t *tray) create(wndProc uintptr) error {
	className, err := syscall.UTF16PtrFromString("MaoTaTrayWindow")
	if err != nil {
		return err
	}
	hInstance, _, _ := procGetModuleHandleW.Call(0)
	class := wndClassEx{
		cbSize:        uint32(unsafe.Sizeof(wndClassEx{})),
		lpfnWndProc:   wndProc,
		hInstance:     hInstance,
		lpszClassName: className,
	}
	atom, _, callErr := procRegisterClassExW.Call(uintptr(unsafe.Pointer(&class)))
	runtime.KeepAlive(className)
	if atom == 0 {
		return errors.New("RegisterClassExW: " + callErr.Error())
	}
	hwnd, _, createErr := procCreateWindowExW.Call(
		0,
		uintptr(unsafe.Pointer(className)),
		uintptr(unsafe.Pointer(className)),
		0,
		0, 0, 0, 0,
		0, 0,
		hInstance,
		0,
	)
	runtime.KeepAlive(className)
	if hwnd == 0 {
		return errors.New("CreateWindowExW: " + createErr.Error())
	}
	t.mu.Lock()
	t.hwnd = hwnd
	stopped := t.stopped
	t.mu.Unlock()
	if stopped {
		procPostMessageW.Call(hwnd, wmClose, 0, 0)
	}
	return nil
}

func loadTrayIcon() (uintptr, bool) {
	exe, err := os.Executable()
	if err == nil {
		if path, convErr := syscall.UTF16PtrFromString(exe); convErr == nil {
			var large, small uintptr
			count, _, _ := procExtractIconExW.Call(
				uintptr(unsafe.Pointer(path)),
				0,
				uintptr(unsafe.Pointer(&large)),
				uintptr(unsafe.Pointer(&small)),
				1,
			)
			runtime.KeepAlive(path)
			if count > 0 {
				if small != 0 {
					if large != 0 {
						procDestroyIcon.Call(large)
					}
					return small, true
				}
				if large != 0 {
					return large, true
				}
			}
		}
	}
	icon, _, _ := procLoadIconW.Call(0, idiApplication)
	return icon, false
}

func (t *tray) add() {
	icon, owned := loadTrayIcon()
	if icon == 0 {
		t.logf("tray icon:", errors.New("no icon"))
		return
	}
	t.mu.Lock()
	t.icon = icon
	t.owned = owned
	t.nid = notifyIconData{
		cbSize:           uint32(unsafe.Sizeof(notifyIconData{})),
		hWnd:             t.hwnd,
		uID:              1,
		uFlags:           nifMessage | nifIcon | nifTip | nifShowTip,
		uCallbackMessage: trayMessage,
		hIcon:            icon,
		uVersion:         notifyIconVersion4,
	}
	copy(t.nid.szTip[:], utf16.Encode([]rune("MaoTa")))
	ok, _, callErr := procShellNotifyIconW.Call(nimAdd, uintptr(unsafe.Pointer(&t.nid)))
	if ok == 0 {
		t.mu.Unlock()
		t.logf("tray icon:", errors.New("Shell_NotifyIconW add: "+callErr.Error()))
		return
	}
	procShellNotifyIconW.Call(nimSetVersion, uintptr(unsafe.Pointer(&t.nid)))
	t.added = true
	t.mu.Unlock()
}

func (t *tray) remove() {
	t.mu.Lock()
	defer t.mu.Unlock()
	if !t.added {
		return
	}
	t.added = false
	procShellNotifyIconW.Call(nimDelete, uintptr(unsafe.Pointer(&t.nid)))
}

func (t *tray) cleanup() {
	t.remove()
	t.mu.Lock()
	icon := t.icon
	owned := t.owned
	t.icon = 0
	t.owned = false
	t.mu.Unlock()
	if owned && icon != 0 {
		procDestroyIcon.Call(icon)
	}
}

func (t *tray) loop() {
	var msg winMsg
	for {
		ret, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(ret) <= 0 {
			return
		}
		procTranslateMessage.Call(uintptr(unsafe.Pointer(&msg)))
		procDispatchMessageW.Call(uintptr(unsafe.Pointer(&msg)))
	}
}

func (t *tray) windowProc(hwnd, msg, wParam, lParam uintptr) uintptr {
	switch uint32(msg) {
	case trayMessage:
		event := uint32(lParam) & 0xFFFF
		switch event {
		case wmLButtonUp, wmLButtonDblClk, ninSelect, ninKeySelect:
			go t.show()
		case wmRButtonUp, wmContextMenu:
			t.menu(hwnd)
		}
		return 0
	case wmClose:
		procDestroyWindow.Call(hwnd)
		return 0
	case wmDestroy:
		t.remove()
		procPostQuitMessage.Call(0)
		return 0
	}
	ret, _, _ := procDefWindowProcW.Call(hwnd, msg, wParam, lParam)
	return ret
}

func (t *tray) menu(hwnd uintptr) {
	menu, _, _ := procCreatePopupMenu.Call()
	if menu == 0 {
		return
	}
	defer procDestroyMenu.Call(menu)

	showText, _ := syscall.UTF16PtrFromString("显示 MaoTa")
	quitText, _ := syscall.UTF16PtrFromString("退出")
	procAppendMenuW.Call(menu, mfString, cmdShow, uintptr(unsafe.Pointer(showText)))
	procAppendMenuW.Call(menu, mfSeparator, 0, 0)
	procAppendMenuW.Call(menu, mfString, cmdQuit, uintptr(unsafe.Pointer(quitText)))
	procSetMenuDefaultItem.Call(menu, cmdShow, 0)

	var cursor point
	procGetCursorPos.Call(uintptr(unsafe.Pointer(&cursor)))
	procSetForegroundWindow.Call(hwnd)
	chosen, _, _ := procTrackPopupMenuEx.Call(
		menu,
		tpmReturnCmd|tpmRightButton,
		uintptr(cursor.x),
		uintptr(cursor.y),
		hwnd,
		0,
	)
	procPostMessageW.Call(hwnd, wmNull, 0, 0)
	runtime.KeepAlive(showText)
	runtime.KeepAlive(quitText)

	switch chosen {
	case cmdShow:
		go t.show()
	case cmdQuit:
		go t.quit()
	}
}
