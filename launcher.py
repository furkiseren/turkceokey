# PATCH_ID: LAUNCHER_COLLAPSIBLE_INLINE_COMMAND_ADMIN_ROUTE_FIX
# PATCH_ID: EXIT_POPUP_AND_LAUNCHER_COMMAND
# launcher.py
# Okey Game Server + Client Launcher

import ctypes
import json
import os
import shutil
import signal
import subprocess
import threading
import time
import tkinter as tk
import urllib.error
import urllib.request
import webbrowser
from tkinter import messagebox, ttk

PROJECT_DIR = os.path.dirname(os.path.abspath(__file__))
SERVER_DIR = os.path.join(PROJECT_DIR, "server")
CLIENT_DIR = os.path.join(PROJECT_DIR, "client")
CONFIG_PATH = os.path.join(PROJECT_DIR, "launcher_config.json")

DEFAULT_CONFIG = {
    "admin_secret": "",
    "client_url": "http://localhost:5173",
    "server_url": "http://localhost:3000",
}


def load_config():
    if not os.path.exists(CONFIG_PATH):
        save_config(DEFAULT_CONFIG)
        return dict(DEFAULT_CONFIG)

    try:
        with open(CONFIG_PATH, "r", encoding="utf-8") as file:
            data = json.load(file)

        config = dict(DEFAULT_CONFIG)
        config.update(data)
        return config
    except Exception:
        return dict(DEFAULT_CONFIG)


def save_config(config):
    with open(CONFIG_PATH, "w", encoding="utf-8") as file:
        json.dump(config, file, indent=2, ensure_ascii=False)


def is_windows_dark_mode():
    if os.name != "nt":
        return True

    try:
        import winreg

        key = winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
        )

        value, _ = winreg.QueryValueEx(key, "AppsUseLightTheme")
        return value == 0
    except Exception:
        return True


def apply_windows_dark_titlebar(root, enabled=True):
    if os.name != "nt":
        return

    try:
        root.update_idletasks()
        hwnd = ctypes.windll.user32.GetParent(root.winfo_id())

        value = ctypes.c_int(1 if enabled else 0)

        for attribute in (20, 19):
            ctypes.windll.dwmapi.DwmSetWindowAttribute(
                hwnd,
                attribute,
                ctypes.byref(value),
                ctypes.sizeof(value),
            )
    except Exception:
        pass


def find_command(command_name):
    if os.name == "nt":
        if command_name == "npm":
            return shutil.which("npm.cmd") or shutil.which("npm") or "npm.cmd"

        if command_name == "node":
            return shutil.which("node.exe") or shutil.which("node") or "node.exe"

    return shutil.which(command_name) or command_name


class ProcessController:
    def __init__(self, name, cwd, command_factory, log_callback, extra_env_factory=None):
        self.name = name
        self.cwd = cwd
        self.command_factory = command_factory
        self.log_callback = log_callback
        self.extra_env_factory = extra_env_factory or (lambda: {})

        self.process = None
        self.reader_thread = None
        self.is_stopping = False

    def is_running(self):
        return self.process is not None and self.process.poll() is None

    def start(self):
        if self.is_running():
            self.log(f"{self.name} zaten çalışıyor.")
            return

        if not os.path.isdir(self.cwd):
            self.log(f"HATA: Klasör bulunamadı: {self.cwd}")
            return

        command = self.command_factory()

        env = os.environ.copy()
        env.update(self.extra_env_factory())

        self.is_stopping = False

        try:
            creationflags = 0

            if os.name == "nt":
                creationflags = (
                    subprocess.CREATE_NEW_PROCESS_GROUP
                    | subprocess.CREATE_NO_WINDOW
                )

            self.process = subprocess.Popen(
                command,
                cwd=self.cwd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                env=env,
                creationflags=creationflags,
                shell=False,
            )

            self.log(f"{self.name} başlatıldı. PID: {self.process.pid}")
            self.log(f"Komut: {' '.join(command)}")

            self.reader_thread = threading.Thread(
                target=self._read_output,
                daemon=True,
            )
            self.reader_thread.start()

        except FileNotFoundError:
            self.log(
                f"HATA: Komut bulunamadı: {command[0]}\n"
                f"Node.js / npm PATH içinde olmayabilir."
            )
        except Exception as error:
            self.log(f"HATA: {self.name} başlatılamadı: {error}")

    def stop(self):
        if not self.is_running():
            self.log(f"{self.name} zaten kapalı.")
            self.process = None
            return

        self.is_stopping = True
        self.log(f"{self.name} durduruluyor...")

        try:
            if os.name == "nt":
                subprocess.run(
                    ["taskkill", "/PID", str(self.process.pid), "/T", "/F"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
            else:
                os.killpg(os.getpgid(self.process.pid), signal.SIGTERM)

            self.process = None
            self.log(f"{self.name} durduruldu.")

        except Exception as error:
            self.log(f"HATA: {self.name} durdurulamadı: {error}")

    def restart(self):
        self.log(f"{self.name} yeniden başlatılıyor...")
        self.stop()
        time.sleep(1)
        self.start()

    def _read_output(self):
        if not self.process or not self.process.stdout:
            return

        for line in self.process.stdout:
            clean_line = line.rstrip()
            if clean_line:
                self.log(clean_line)

        if self.process and not self.is_stopping:
            code = self.process.poll()
            self.log(f"{self.name} kapandı. Exit code: {code}")

    def log(self, text):
        self.log_callback(self.name, text)


class LauncherApp:
    def __init__(self, root):
        self.root = root
        self.config = load_config()
        self.dark_mode = is_windows_dark_mode()

        self.root.title("Okey Game Launcher")
        self.root.geometry("1120x820")
        self.root.minsize(940, 680)

        self.collapsible_sections = {}

        self.admin_secret_var = tk.StringVar(value=self.config["admin_secret"])
        self.client_url_var = tk.StringVar(value=self.config["client_url"])
        self.server_url_var = tk.StringVar(value=self.config["server_url"])

        self.reset_username_var = tk.StringVar()
        self.reset_password_var = tk.StringVar()
        self.command_input_var = tk.StringVar()

        self.server = ProcessController(
            name="SERVER",
            cwd=SERVER_DIR,
            command_factory=self.server_command,
            log_callback=self.add_log,
            extra_env_factory=self.server_env,
        )

        self.client = ProcessController(
            name="CLIENT",
            cwd=CLIENT_DIR,
            command_factory=self.client_command,
            log_callback=self.add_log,
        )

        self._setup_theme()
        self._build_ui()

        apply_windows_dark_titlebar(self.root, self.dark_mode)

        self._update_status_loop()
        self.root.protocol("WM_DELETE_WINDOW", self.on_close)

    def server_command(self):
        node = find_command("node")
        return [node, "index.js"]

    def client_command(self):
        npm = find_command("npm")
        return [npm, "run", "dev"]

    def server_env(self):
        return {
            "ADMIN_SECRET": self.admin_secret_var.get().strip(),
        }

    def _setup_theme(self):
        if self.dark_mode:
            self.colors = {
                "bg": "#202123",
                "panel": "#2A2B2F",
                "panel2": "#343541",
                "text": "#ECECF1",
                "muted": "#C5C5D2",
                "border": "#565869",
                "button": "#3E3F4B",
                "button_hover": "#4A4B57",
                "button_active": "#10A37F",
                "danger": "#B91C1C",
                "entry_bg": "#343541",
                "entry_fg": "#ECECF1",
                "log_bg": "#17181C",
                "log_fg": "#ECECF1",
                "select_bg": "#10A37F",
            }
        else:
            self.colors = {
                "bg": "#F7F7F8",
                "panel": "#FFFFFF",
                "panel2": "#ECECF1",
                "text": "#202123",
                "muted": "#5F606A",
                "border": "#D9D9E3",
                "button": "#FFFFFF",
                "button_hover": "#ECECF1",
                "button_active": "#10A37F",
                "danger": "#DC2626",
                "entry_bg": "#FFFFFF",
                "entry_fg": "#202123",
                "log_bg": "#FFFFFF",
                "log_fg": "#202123",
                "select_bg": "#10A37F",
            }

        self.root.configure(bg=self.colors["bg"])

        style = ttk.Style()

        try:
            style.theme_use("clam")
        except Exception:
            pass

        style.configure(
            ".",
            background=self.colors["bg"],
            foreground=self.colors["text"],
            fieldbackground=self.colors["entry_bg"],
            bordercolor=self.colors["border"],
            lightcolor=self.colors["border"],
            darkcolor=self.colors["border"],
            troughcolor=self.colors["panel2"],
            selectbackground=self.colors["select_bg"],
            selectforeground="#FFFFFF",
            font=("Segoe UI", 10),
        )

        style.configure("TFrame", background=self.colors["bg"])

        style.configure(
            "TLabelframe",
            background=self.colors["bg"],
            foreground=self.colors["text"],
            bordercolor=self.colors["border"],
            relief="solid",
        )

        style.configure(
            "TLabelframe.Label",
            background=self.colors["bg"],
            foreground=self.colors["text"],
            font=("Segoe UI", 10, "bold"),
        )

        style.configure(
            "TLabel",
            background=self.colors["bg"],
            foreground=self.colors["text"],
        )

        style.configure(
            "Header.TLabel",
            background=self.colors["bg"],
            foreground=self.colors["text"],
            font=("Segoe UI", 22, "bold"),
        )

        style.configure(
            "TButton",
            background=self.colors["button"],
            foreground=self.colors["text"],
            bordercolor=self.colors["border"],
            focusthickness=0,
            focuscolor=self.colors["button"],
            padding=(10, 7),
        )

        style.map(
            "TButton",
            background=[
                ("active", self.colors["button_hover"]),
                ("pressed", self.colors["button_active"]),
                ("disabled", self.colors["panel2"]),
            ],
            foreground=[
                ("disabled", self.colors["muted"]),
            ],
        )

        style.configure(
            "Accent.TButton",
            background=self.colors["button_active"],
            foreground="#FFFFFF",
            bordercolor=self.colors["button_active"],
        )

        style.map(
            "Accent.TButton",
            background=[
                ("active", "#0E906F"),
                ("pressed", "#0B7A5D"),
            ],
        )

        style.configure(
            "Danger.TButton",
            background=self.colors["danger"],
            foreground="#FFFFFF",
            bordercolor=self.colors["danger"],
        )

        style.map(
            "Danger.TButton",
            background=[
                ("active", "#991B1B"),
                ("pressed", "#7F1D1D"),
            ],
        )

        style.configure(
            "TEntry",
            fieldbackground=self.colors["entry_bg"],
            foreground=self.colors["entry_fg"],
            insertcolor=self.colors["entry_fg"],
            bordercolor=self.colors["border"],
            lightcolor=self.colors["border"],
            darkcolor=self.colors["border"],
            padding=7,
        )

        style.configure(
            "Vertical.TScrollbar",
            background=self.colors["button"],
            troughcolor=self.colors["log_bg"],
            bordercolor=self.colors["border"],
            arrowcolor=self.colors["text"],
        )


    def create_collapsible_section(self, parent, title, row, *, sticky="ew", padx=18, pady=8):
        container = ttk.Frame(parent)
        container.grid(row=row, column=0, sticky=sticky, padx=padx, pady=pady)
        container.columnconfigure(0, weight=1)

        expanded_var = tk.BooleanVar(value=True)

        header = ttk.Button(
            container,
            text=f"▾ {title}",
            command=lambda: self.toggle_collapsible_section(title),
        )
        header.grid(row=0, column=0, sticky="ew")

        body = ttk.Frame(container)
        body.grid(row=1, column=0, sticky=sticky)
        body.columnconfigure(0, weight=1)

        self.collapsible_sections[title] = {
            "container": container,
            "body": body,
            "button": header,
            "expanded": expanded_var,
        }

        return body

    def toggle_collapsible_section(self, title):
        section = self.collapsible_sections.get(title)

        if not section:
            return

        expanded = section["expanded"].get()
        section["expanded"].set(not expanded)

        if expanded:
            section["body"].grid_remove()
            section["button"].config(text=f"▸ {title}")
        else:
            section["body"].grid()
            section["button"].config(text=f"▾ {title}")


    def _build_ui(self):
        self.root.columnconfigure(0, weight=1)
        self.root.rowconfigure(4, weight=1)

        title = ttk.Label(
            self.root,
            text="Okey Game Launcher",
            style="Header.TLabel",
        )
        title.grid(row=0, column=0, sticky="w", padx=18, pady=(16, 8))

        settings_section = self.create_collapsible_section(self.root, "Ayarlar", row=1)
        settings_frame = ttk.LabelFrame(settings_section, text="")
        settings_frame.grid(row=0, column=0, sticky="ew")
        settings_frame.columnconfigure(1, weight=1)
        settings_frame.columnconfigure(3, weight=1)

        ttk.Label(settings_frame, text="Admin Şifresi:").grid(
            row=0, column=0, sticky="w", padx=12, pady=10
        )

        self.admin_entry = ttk.Entry(
            settings_frame,
            textvariable=self.admin_secret_var,
            show="*",
        )
        self.admin_entry.grid(row=0, column=1, sticky="ew", padx=8, pady=10)

        ttk.Button(
            settings_frame,
            text="Göster/Gizle",
            command=self.toggle_admin_secret_visibility,
        ).grid(row=0, column=2, sticky="w", padx=4, pady=10)

        ttk.Button(
            settings_frame,
            text="Kaydet",
            style="Accent.TButton",
            command=self.save_launcher_settings,
        ).grid(row=0, column=3, sticky="e", padx=12, pady=10)

        ttk.Label(settings_frame, text="Client URL:").grid(
            row=1, column=0, sticky="w", padx=12, pady=10
        )

        ttk.Entry(settings_frame, textvariable=self.client_url_var).grid(
            row=1, column=1, columnspan=2, sticky="ew", padx=8, pady=10
        )

        ttk.Button(
            settings_frame,
            text="Oyunu Aç",
            command=self.open_game,
        ).grid(row=1, column=3, sticky="e", padx=12, pady=10)

        ttk.Label(settings_frame, text="Server URL:").grid(
            row=2, column=0, sticky="w", padx=12, pady=10
        )

        ttk.Entry(settings_frame, textvariable=self.server_url_var).grid(
            row=2, column=1, columnspan=3, sticky="ew", padx=8, pady=10
        )

        admin_section = self.create_collapsible_section(self.root, "Admin Şifre Sıfırlama", row=2)
        admin_frame = ttk.LabelFrame(admin_section, text="")
        admin_frame.grid(row=0, column=0, sticky="ew")
        admin_frame.columnconfigure(1, weight=1)
        admin_frame.columnconfigure(3, weight=1)

        ttk.Label(admin_frame, text="Kullanıcı adı:").grid(
            row=0, column=0, sticky="w", padx=12, pady=10
        )

        ttk.Entry(admin_frame, textvariable=self.reset_username_var).grid(
            row=0, column=1, sticky="ew", padx=8, pady=10
        )

        ttk.Label(admin_frame, text="Yeni şifre:").grid(
            row=0, column=2, sticky="w", padx=12, pady=10
        )

        self.reset_password_entry = ttk.Entry(
            admin_frame,
            textvariable=self.reset_password_var,
            show="*",
        )
        self.reset_password_entry.grid(row=0, column=3, sticky="ew", padx=8, pady=10)

        ttk.Button(
            admin_frame,
            text="Şifreyi Sıfırla",
            style="Danger.TButton",
            command=self.admin_reset_password,
        ).grid(row=0, column=4, sticky="e", padx=12, pady=10)

        top_section = self.create_collapsible_section(self.root, "Server / Client", row=3)
        top_frame = ttk.Frame(top_section)
        top_frame.grid(row=0, column=0, sticky="ew")
        top_frame.columnconfigure(0, weight=1)
        top_frame.columnconfigure(1, weight=1)

        server_frame = ttk.LabelFrame(top_frame, text="Server")
        server_frame.grid(row=0, column=0, sticky="nsew", padx=(0, 8))
        server_frame.columnconfigure(0, weight=1)

        self.server_status = ttk.Label(server_frame, text="Durum: Kapalı")
        self.server_status.grid(row=0, column=0, sticky="w", padx=12, pady=10)

        server_buttons = ttk.Frame(server_frame)
        server_buttons.grid(row=1, column=0, sticky="ew", padx=10, pady=(0, 12))

        ttk.Button(
            server_buttons,
            text="Başlat",
            style="Accent.TButton",
            command=self.server.start,
        ).pack(side="left", padx=4)

        ttk.Button(
            server_buttons,
            text="Durdur",
            style="Danger.TButton",
            command=self.server.stop,
        ).pack(side="left", padx=4)

        ttk.Button(
            server_buttons,
            text="Yeniden Başlat",
            command=self.server.restart,
        ).pack(side="left", padx=4)

        client_frame = ttk.LabelFrame(top_frame, text="Client")
        client_frame.grid(row=0, column=1, sticky="nsew", padx=(8, 0))
        client_frame.columnconfigure(0, weight=1)

        self.client_status = ttk.Label(client_frame, text="Durum: Kapalı")
        self.client_status.grid(row=0, column=0, sticky="w", padx=12, pady=10)

        client_buttons = ttk.Frame(client_frame)
        client_buttons.grid(row=1, column=0, sticky="ew", padx=10, pady=(0, 12))

        ttk.Button(
            client_buttons,
            text="Başlat",
            style="Accent.TButton",
            command=self.client.start,
        ).pack(side="left", padx=4)

        ttk.Button(
            client_buttons,
            text="Durdur",
            style="Danger.TButton",
            command=self.client.stop,
        ).pack(side="left", padx=4)

        ttk.Button(
            client_buttons,
            text="Yeniden Başlat",
            command=self.client.restart,
        ).pack(side="left", padx=4)

        log_section = self.create_collapsible_section(self.root, "Loglar", row=4, sticky="nsew")
        log_section.rowconfigure(0, weight=1)

        log_frame = ttk.LabelFrame(log_section, text="")
        log_frame.grid(row=0, column=0, sticky="nsew")
        log_frame.columnconfigure(0, weight=1)
        log_frame.rowconfigure(0, weight=1)

        self.log_text = tk.Text(
            log_frame,
            wrap="word",
            bg=self.colors["log_bg"],
            fg=self.colors["log_fg"],
            insertbackground=self.colors["log_fg"],
            selectbackground=self.colors["select_bg"],
            selectforeground="#FFFFFF",
            font=("Consolas", 10),
            relief="flat",
            bd=0,
            padx=10,
            pady=10,
        )
        self.log_text.grid(row=0, column=0, sticky="nsew")

        scrollbar = ttk.Scrollbar(log_frame, orient="vertical", command=self.log_text.yview)
        scrollbar.grid(row=0, column=1, sticky="ns")
        self.log_text.configure(yscrollcommand=scrollbar.set)

        self.log_text.tag_configure("SERVER", foreground="#7DD3FC")
        self.log_text.tag_configure("CLIENT", foreground="#C084FC")
        self.log_text.tag_configure("SYSTEM", foreground="#FBBF24")
        self.log_text.tag_configure("ERROR", foreground="#F87171")

        command_bar = ttk.Frame(log_frame)
        command_bar.grid(row=1, column=0, columnspan=2, sticky="ew", pady=(6, 0))
        command_bar.columnconfigure(0, weight=1)

        self.command_entry = ttk.Entry(
            command_bar,
            textvariable=self.command_input_var,
        )
        self.command_entry.grid(row=0, column=0, sticky="ew")
        self.command_entry.bind("<Return>", lambda event: self.send_server_command())

        ttk.Button(
            command_bar,
            text="✈",
            style="Accent.TButton",
            command=self.send_server_command,
            width=4,
        ).grid(row=0, column=1, sticky="e", padx=(6, 0))

        bottom_section = self.create_collapsible_section(self.root, "Genel Kontroller", row=5)
        bottom_frame = ttk.Frame(bottom_section)
        bottom_frame.grid(row=0, column=0, sticky="ew")

        ttk.Button(
            bottom_frame,
            text="Hepsini Başlat",
            style="Accent.TButton",
            command=self.start_all,
        ).pack(side="left", padx=4)

        ttk.Button(
            bottom_frame,
            text="Hepsini Durdur",
            style="Danger.TButton",
            command=self.stop_all,
        ).pack(side="left", padx=4)

        ttk.Button(
            bottom_frame,
            text="Hepsini Yeniden Başlat",
            command=self.restart_all,
        ).pack(side="left", padx=4)

        ttk.Button(
            bottom_frame,
            text="Logları Temizle",
            command=self.clear_logs,
        ).pack(side="right", padx=4)

        self.add_log("SYSTEM", f"Proje klasörü: {PROJECT_DIR}")
        self.add_log("SYSTEM", f"Server klasörü: {SERVER_DIR}")
        self.add_log("SYSTEM", f"Client klasörü: {CLIENT_DIR}")
        self.add_log("SYSTEM", f"Windows tema: {'Koyu' if self.dark_mode else 'Açık'}")
        self.add_log("SYSTEM", f"Node: {find_command('node')}")
        self.add_log("SYSTEM", f"NPM: {find_command('npm')}")

    def toggle_admin_secret_visibility(self):
        current = self.admin_entry.cget("show")
        self.admin_entry.config(show="" if current == "*" else "*")

    def save_launcher_settings(self):
        self.config["admin_secret"] = self.admin_secret_var.get().strip()
        self.config["client_url"] = (
            self.client_url_var.get().strip()
            or DEFAULT_CONFIG["client_url"]
        )
        self.config["server_url"] = (
            self.server_url_var.get().strip()
            or DEFAULT_CONFIG["server_url"]
        )

        save_config(self.config)

        self.add_log("SYSTEM", "Ayarlar kaydedildi.")

        messagebox.showinfo(
            "Ayarlar kaydedildi",
            "Admin şifresi, server URL ve client URL kaydedildi.\n"
            "Server çalışıyorsa yeni admin şifresinin geçmesi için serverı yeniden başlat.",
        )


    def send_server_command(self):
        command = self.command_input_var.get().strip()
        admin_secret = self.admin_secret_var.get().strip()
        server_url = self.server_url_var.get().strip().rstrip("/")

        if not command:
            messagebox.showwarning("Eksik bilgi", "Komut boş olamaz.")
            return

        if not admin_secret:
            messagebox.showwarning("Eksik bilgi", "Admin şifresi boş olamaz.")
            return

        def worker():
            try:
                payload = json.dumps({
                    "command": command,
                }).encode("utf-8")

                request = urllib.request.Request(
                    f"{server_url}/admin/command",
                    data=payload,
                    method="POST",
                    headers={
                        "Content-Type": "application/json",
                        "x-admin-secret": admin_secret,
                    },
                )

                with urllib.request.urlopen(request, timeout=8) as response:
                    raw = response.read().decode("utf-8")
                    data = json.loads(raw)

                if data.get("ok"):
                    message = data.get("message", "Komut çalıştırıldı.")
                    self.add_log("SYSTEM", f"Komut çalıştırıldı: {command} -> {message}")
                    self.root.after(0, self.command_input_var.set, "")
                    self.root.after(0, lambda: messagebox.showinfo("Başarılı", message))
                else:
                    error = data.get("error", "Bilinmeyen hata")
                    self.add_log("ERROR", f"Komut başarısız: {error}")
                    self.root.after(0, lambda: messagebox.showerror("Hata", error))

            except urllib.error.HTTPError as error:
                try:
                    body = error.read().decode("utf-8")
                    data = json.loads(body)
                    message = data.get("error", body)
                except Exception:
                    message = str(error)

                self.add_log("ERROR", f"Komut HTTP hatası: {message}")
                self.root.after(0, lambda: messagebox.showerror("Hata", message))

            except Exception as error:
                self.add_log("ERROR", f"Komut hatası: {error}")
                self.root.after(0, lambda: messagebox.showerror(
                    "Hata",
                    f"Komut çalıştırılamadı:\n{error}",
                ))

        threading.Thread(target=worker, daemon=True).start()


    def admin_reset_password(self):
        username = self.reset_username_var.get().strip()
        new_password = self.reset_password_var.get().strip()
        admin_secret = self.admin_secret_var.get().strip()
        server_url = self.server_url_var.get().strip().rstrip("/")

        if not username:
            messagebox.showwarning("Eksik bilgi", "Kullanıcı adı boş olamaz.")
            return

        if len(new_password) < 6:
            messagebox.showwarning("Eksik bilgi", "Yeni şifre en az 6 karakter olmalı.")
            return

        if not admin_secret:
            messagebox.showwarning("Eksik bilgi", "Admin şifresi boş olamaz.")
            return

        confirm = messagebox.askyesno(
            "Şifre sıfırlama",
            f"{username} kullanıcısının şifresi sıfırlansın mı?",
        )

        if not confirm:
            return

        def worker():
            try:
                payload = json.dumps({
                    "username": username,
                    "newPassword": new_password,
                }).encode("utf-8")

                request = urllib.request.Request(
                    f"{server_url}/auth/admin/reset-password",
                    data=payload,
                    method="POST",
                    headers={
                        "Content-Type": "application/json",
                        "x-admin-secret": admin_secret,
                    },
                )

                with urllib.request.urlopen(request, timeout=8) as response:
                    raw = response.read().decode("utf-8")
                    data = json.loads(raw)

                if data.get("ok"):
                    self.add_log(
                        "SYSTEM",
                        f"{username} kullanıcısının şifresi sıfırlandı.",
                    )

                    self.root.after(0, lambda: messagebox.showinfo(
                        "Başarılı",
                        f"{username} kullanıcısının şifresi sıfırlandı.",
                    ))

                    self.root.after(0, self.reset_password_var.set, "")
                else:
                    error = data.get("error", "Bilinmeyen hata")
                    self.add_log("ERROR", f"Şifre sıfırlama başarısız: {error}")
                    self.root.after(0, lambda: messagebox.showerror("Hata", error))

            except urllib.error.HTTPError as error:
                try:
                    body = error.read().decode("utf-8")
                    data = json.loads(body)
                    message = data.get("error", body)
                except Exception:
                    message = str(error)

                self.add_log("ERROR", f"Şifre sıfırlama HTTP hatası: {message}")
                self.root.after(0, lambda: messagebox.showerror("Hata", message))

            except Exception as error:
                self.add_log("ERROR", f"Şifre sıfırlama hatası: {error}")
                self.root.after(0, lambda: messagebox.showerror(
                    "Hata",
                    f"Şifre sıfırlanamadı:\n{error}",
                ))

        threading.Thread(target=worker, daemon=True).start()

    def start_all(self):
        self.server.start()
        self.root.after(1200, self.client.start)

    def stop_all(self):
        self.client.stop()
        self.server.stop()

    def restart_all(self):
        self.stop_all()
        self.root.after(1500, self.start_all)

    def open_game(self):
        webbrowser.open(
            self.client_url_var.get().strip()
            or DEFAULT_CONFIG["client_url"]
        )

    def clear_logs(self):
        self.log_text.delete("1.0", tk.END)

    def add_log(self, source, text):
        def write():
            tag = source

            if "HATA" in text.upper() or "ERROR" in text.upper():
                tag = "ERROR"

            timestamp = time.strftime("%H:%M:%S")
            line = f"[{timestamp}] [{source}] {text}\n"

            self.log_text.insert(tk.END, line, tag)
            self.log_text.see(tk.END)

        self.root.after(0, write)

    def _update_status_loop(self):
        server_running = self.server.is_running()
        client_running = self.client.is_running()

        self.server_status.config(
            text=f"Durum: {'Çalışıyor' if server_running else 'Kapalı'}"
        )
        self.client_status.config(
            text=f"Durum: {'Çalışıyor' if client_running else 'Kapalı'}"
        )

        self.root.after(1000, self._update_status_loop)

    def on_close(self):
        server_running = self.server.is_running()
        client_running = self.client.is_running()

        if server_running or client_running:
            result = messagebox.askyesno(
                "Çıkış",
                "Server veya client hâlâ çalışıyor.\nKapatmadan önce durdurulsun mu?",
            )

            if result:
                self.stop_all()

        self.root.destroy()


def main():
    root = tk.Tk()
    LauncherApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()
