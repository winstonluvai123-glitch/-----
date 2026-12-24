#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""《蒸汽时代下的龙与魔法》试玩版 - 本地静态服务器

仅使用 Python 标准库（无任何第三方依赖，requirements.txt 里已标明）。
只监听 127.0.0.1（本机回环），不会触发 Windows 防火墙弹窗。

用法：
    py server.py                 # 自动选择端口并打开默认浏览器
    py server.py --no-browser    # 不自动打开浏览器
    py server.py --port 9000     # 指定起始端口（被占用时自动向后顺延）
"""
import argparse
import http.server
import os
import socket
import sys
import threading
import urllib.request
import webbrowser

TOKEN = 'steam-dragon-demo-server'          # /__ping 识别用：判断端口上是否已是本游戏服务器
ROOT = os.path.dirname(os.path.abspath(__file__))
DEFAULT_PORT = 8765

# 显式声明 MIME，避免部分 Windows 机器注册表把 .js 识别成 text/plain 导致 ES Module 加载失败
MIME = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/plain; charset=utf-8',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
}


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, **MIME}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_GET(self):
        if self.path.split('?')[0] == '/__ping':
            body = TOKEN.encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def log_message(self, fmt, *args):
        pass  # 保持控制台整洁


def probe(port):
    """检查该端口上是否已经在运行本游戏服务器。"""
    try:
        with urllib.request.urlopen('http://127.0.0.1:%d/__ping' % port, timeout=0.4) as r:
            return r.read().decode('utf-8', 'ignore').strip() == TOKEN
    except Exception:
        return False


def port_free(port):
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(('127.0.0.1', port))
            return True
    except OSError:
        return False


def main():
    if sys.version_info < (3, 7):
        print('需要 Python 3.7 及以上版本（当前 %s）。' % sys.version.split()[0])
        return 1
    parser = argparse.ArgumentParser(description='《蒸汽时代下的龙与魔法》试玩版本地服务器')
    parser.add_argument('--port', type=int, default=DEFAULT_PORT, help='起始端口（默认 8765）')
    parser.add_argument('--no-browser', action='store_true', help='启动后不自动打开浏览器')
    args = parser.parse_args()

    if not os.path.isfile(os.path.join(ROOT, 'index.html')):
        print('找不到 index.html：请确认 server.py 与本游戏文件放在同一目录下。')
        return 1

    # 1) 已有实例在运行 → 直接打开浏览器
    for p in range(args.port, args.port + 20):
        if probe(p):
            url = 'http://127.0.0.1:%d/index.html' % p
            print('游戏服务器已在运行：%s' % url)
            if not args.no_browser:
                webbrowser.open(url)
            return 0

    # 2) 找一个空闲端口
    port = None
    for p in range(args.port, args.port + 20):
        if port_free(p):
            port = p
            break
    if port is None:
        print('端口 %d ~ %d 都被占用，无法启动服务器。' % (args.port, args.port + 19))
        return 1

    server_cls = getattr(http.server, 'ThreadingHTTPServer', http.server.HTTPServer)
    try:
        httpd = server_cls(('127.0.0.1', port), Handler)
    except OSError as e:
        print('端口 %d 绑定失败：%s' % (port, e))
        return 1

    url = 'http://127.0.0.1:%d/index.html' % port
    print('=' * 58)
    print('  《蒸汽时代下的龙与魔法》试玩版 · 本地服务器已启动')
    print('  地址：%s' % url)
    print('  关闭本窗口（或按 Ctrl+C）即可停止服务器')
    print('=' * 58)
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print('\n服务器已停止。')
    finally:
        httpd.server_close()
    return 0


if __name__ == '__main__':
    sys.exit(main())
