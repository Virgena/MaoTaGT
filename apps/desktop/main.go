package main

import (
	"context"
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed all:bootstrap
var embedded embed.FS

var version = "0.0.0"

type App struct {
	ctx        context.Context
	launcher   *launcher
	domReady   chan struct{}
	logger     *log.Logger
	tray       *tray
	stopEvents chan struct{}
	stopOnce   sync.Once
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	if a.launcher != nil {
		a.launcher.ctx = ctx
		go a.watchEvents()
		go a.launcher.run()
	}
	a.tray = newTray(a.reveal, a.quit, a.logger)
	a.tray.start()
	go func() {
		time.Sleep(150 * time.Millisecond)
		a.reveal()
	}()
}

func (a *App) Rpc(method string, params string) (string, error) {
	if method == "workspace.pick" {
		return a.pickWorkspace(params), nil
	}
	if a.launcher == nil {
		return "", fmt.Errorf("MaoTa is not ready")
	}
	return a.launcher.rpc(method, params)
}

func (a *App) Update() error {
	exe, err := os.Executable()
	if err != nil {
		return fmt.Errorf("无法定位应用目录：%v", err)
	}
	dir := filepath.Dir(exe)
	updater := filepath.Join(dir, "MaoTaGT.update.exe")
	if _, err := os.Stat(updater); err != nil {
		return fmt.Errorf("未找到更新器 MaoTaGT.update.exe")
	}
	cmd := exec.Command(updater, "-I", "-D", dir)
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x00000008 | 0x00000200}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("启动更新器失败：%v", err)
	}
	go func() {
		_ = cmd.Wait()
	}()
	time.AfterFunc(600*time.Millisecond, a.quit)
	return nil
}

func pickReply(path *string, native bool) string {
	payload, err := json.Marshal(map[string]any{
		"result": map[string]any{"path": path, "native": native},
	})
	if err != nil {
		return `{"result":{"path":null,"native":false}}`
	}
	return string(payload)
}

func (a *App) pickWorkspace(params string) string {
	if a.ctx == nil {
		return pickReply(nil, false)
	}
	var input struct {
		DefaultPath string `json:"default_path"`
	}
	_ = json.Unmarshal([]byte(params), &input)
	options := runtime.OpenDialogOptions{Title: "Select a project folder"}
	if input.DefaultPath != "" {
		if info, err := os.Stat(input.DefaultPath); err == nil && info.IsDir() {
			options.DefaultDirectory = input.DefaultPath
		}
	}
	chosen, err := runtime.OpenDirectoryDialog(a.ctx, options)
	if err != nil {
		return pickReply(nil, false)
	}
	if chosen == "" {
		return pickReply(nil, true)
	}
	return pickReply(&chosen, true)
}

func (a *App) watchEvents() {
	// The desktop window loads the web interface from the host's loopback
	// address, so its events arrive on the page's own event stream. Without a
	// pipe there is nothing to forward into Wails events.
	if a.launcher == nil || a.launcher.pipe == "" {
		return
	}
	for {
		select {
		case <-a.stopEvents:
			return
		default:
		}
		connected := false
		streamEvents(
			a.launcher.pipe,
			func() {
				connected = true
				if a.ctx != nil {
					runtime.EventsEmit(a.ctx, "maota:stream", "open")
				}
			},
			func(data string) {
				if a.ctx != nil {
					runtime.EventsEmit(a.ctx, "maota:event", data)
				}
			},
		)
		if connected && a.ctx != nil {
			runtime.EventsEmit(a.ctx, "maota:stream", "closed")
		}
		select {
		case <-a.stopEvents:
			return
		case <-time.After(300 * time.Millisecond):
		}
	}
}

func (a *App) ready(ctx context.Context) {
	if a.launcher != nil {
		a.launcher.markReady()
	}
	a.reveal()
}

func (a *App) reveal() {
	if a.ctx == nil {
		return
	}
	runtime.WindowShow(a.ctx)
	runtime.WindowUnminimise(a.ctx)
	runtime.WindowSetAlwaysOnTop(a.ctx, true)
	focusOwnWindow()
	time.AfterFunc(400*time.Millisecond, func() {
		if a.ctx == nil {
			return
		}
		runtime.WindowSetAlwaysOnTop(a.ctx, false)
		focusOwnWindow()
	})
}

func (a *App) quit() {
	if a.ctx != nil {
		runtime.Quit(a.ctx)
	}
}

func (a *App) shutdown(ctx context.Context) {
	a.stopOnce.Do(func() {
		if a.stopEvents != nil {
			close(a.stopEvents)
		}
	})
	if a.tray != nil {
		a.tray.stop()
	}
	if a.launcher != nil {
		a.launcher.stop()
	}
}

func openLog(cache string) (string, *os.File, error) {
	dir := filepath.Join(cache, "logs")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", nil, err
	}
	path := filepath.Join(dir, "desktop.log")
	for index := 2; index >= 1; index-- {
		from := fmt.Sprintf("%s.%d", path, index)
		to := fmt.Sprintf("%s.%d", path, index+1)
		_ = os.Rename(from, to)
	}
	_ = os.Rename(path, path+".1")
	file, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return path, nil, err
	}
	return path, file, nil
}

func main() {
	if !holdSingleInstance(nil) {
		return
	}
	dir := appDir()
	userHome, _ := os.UserHomeDir()
	home := ensureDir(resolveDataDir(os.Getenv("MAOTA_HOME"), userHome, dir), filepath.Join(dir, ".maota"))
	cache := ensureDir(resolveCacheDir(os.Getenv("LOCALAPPDATA"), dir), filepath.Join(dir, ".cache"))

	logPath, logFile, logErr := openLog(cache)
	if logErr == nil {
		defer logFile.Close()
		log.SetOutput(logFile)
	}
	logger := log.New(log.Writer(), "", log.LstdFlags)
	logger.Println("MaoTa desktop", version)
	logger.Println("dir:", dir, "home:", home, "cache:", cache, "log:", logPath)
	logger.Println("data dir from env:", os.Getenv("MAOTA_HOME"), "user home:", userHome)

	node := pickNode(os.Getenv("MAOTA_NODE"), dir, exec.LookPath)
	logger.Println("node:", node)

	assets, err := fs.Sub(embedded, "bootstrap")
	if err != nil {
		logger.Fatal(err)
	}

	app := &App{
		domReady:   make(chan struct{}),
		logger:     logger,
		stopEvents: make(chan struct{}),
	}
	app.launcher = newLauncher(context.Background(), dir, home, node, logPath, logger)

	err = wails.Run(&options.App{
		Title:     "MaoTa " + version,
		Width:     1280,
		Height:    860,
		MinWidth:  900,
		MinHeight: 600,
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		Bind:              []interface{}{app},
		OnStartup:         app.startup,
		OnDomReady:        app.ready,
		OnShutdown:        app.shutdown,
		HideWindowOnClose: true,
		SingleInstanceLock: &options.SingleInstanceLock{
			UniqueId: "maota-desktop-single-instance",
			OnSecondInstanceLaunch: func(options.SecondInstanceData) {
				app.reveal()
			},
		},
		Windows: &windows.Options{
			WebviewIsTransparent: false,
			WindowIsTranslucent:  false,
			WebviewUserDataPath:  webviewDir(cache, dir),
		},
	})
	if err != nil {
		logger.Fatal(err)
	}
}
