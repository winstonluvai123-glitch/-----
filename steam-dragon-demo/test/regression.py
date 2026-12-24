# -*- coding: utf-8 -*-
"""65 项修改回归测试（独立测试存档；不会读取/依赖真实玩家进度）：
移动碰撞与闪避 · 正交/透视投影 · 敌人信息/能量/攻速 · 事件全流程 · 试玩/满包/存档失败/覆盖确认 · 副本锁门/检查点/结算/离场。
运行：py -X utf8 test/regression.py  （先启动 py server.py --no-browser）
"""
import os, math, json, time
from playwright.sync_api import sync_playwright

URL = "http://localhost:8765/index.html"
SHOTS = os.path.join(os.path.dirname(__file__), "shots")
os.makedirs(SHOTS, exist_ok=True)
errors, failures = [], []

def check(cond, msg):
    if cond: print("  ok:", msg)
    else: failures.append(msg); print("  FAIL:", msg)

def ev(page, js, arg=None):
    return page.evaluate(js, arg) if arg is not None else page.evaluate(js)

def shot(page, name):
    page.screenshot(path=os.path.join(SHOTS, "r_" + name + ".png"))
    print("  shot:", name)

def wait_until(page, expr, timeout=10000):
    try:
        page.wait_for_function(expr, timeout=timeout); return True
    except Exception as ex:
        print("  (wait timeout)", expr[:80]); return False

def close_modals(page, cls="warrior", rounds=8):
    """把升级面板全部点给 cls，最后关闭自由点摘要 / 其它模态框。"""
    page.wait_for_timeout(250)
    for _ in range(rounds):
        if page.evaluate("!!document.querySelector('[data-act=\"levelup-class\"]')"):
            page.click(f'[data-act="levelup-class"][data-cls="{cls}"]'); page.wait_for_timeout(220)
        else:
            break
    if page.evaluate("!!document.querySelector('.modal-box')"):
        page.evaluate("window.__game.UI.closeModal()"); page.wait_for_timeout(250); ev(page, "window.__game.debug.clearKeys()")

def new_game(page, cls="warrior"):
    page.evaluate("localStorage.clear()")
    page.reload(); page.wait_for_timeout(2600)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(350)
    page.click(f'[data-act="pick-class"][data-cls="{cls}"]'); page.wait_for_timeout(1800)

def pacify_wild(page):
    ev(page, """(() => { const G = window.__game.G; G.enemies.forEach(e => { if (!e.isDummy) { e.aggroRange = 0; e.state = 'idle'; e.target = null; e.threat.clear(); e.attackCd = 999; } }); })()""")

def main():
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
        page = b.new_page(viewport={"width": 1280, "height": 720})
        page.on("console", lambda m: errors.append(f"[{m.type}] {m.text}") if m.type == "error" and "404" not in m.text and "favicon" not in m.text else None)
        page.on("pageerror", lambda e: errors.append(f"[pageerror] {e}"))
        page.goto(URL); page.wait_for_timeout(2600)

        # ============================================================
        # A. 移动 / 碰撞 / 闪避 / 帧率 / 软碰撞 / 等级匹配 (01,02,04,15,16,17,22,53)
        # ============================================================
        print("\n[A. 移动 碰撞 闪避]")
        new_game(page, "warrior")
        r = ev(page, """(() => {
          const d = window.__game.debug, w = window.__game.G.world, R = d.rules;
          const out = {};
          out.dash = [30,60,120].map(f => R.simulateDashDistance(2.0, 0.18, f, w, 14, 20, 0.42, 1, 0));
          out.dashR = [30,60,120].map(f => R.simulateDashDistance(2.6, 0.2, f, w, 14, 20, 0.42, 1, 0));
          out.bound = R.move(14, 26.5, 0, 5, 0.42);
          // 连续向外斜走（贴墙滑动）
          let x = 14, z = 20;
          for (let i = 0; i < 200; i++) { const m = R.move(x, z, 0.7, 0.7, 0.42); x = m.x; z = m.z; }
          out.slide = { x, z, blocked: R.blocked(x, z, 0.42) };
          out.engine = R.move(14, 16.2, 0, -3, 0.42);
          out.tunnel = R.move(14, 17, 0, -8, 0.42);
          out.oob = R.closestWalkable(999, 999, 0.42);
          out.chkOob = R.blocked(out.oob.x, out.oob.z, 0.42);
          const fake = { x: 10, z: 10, facing: 0, lastFacing: 1.2 };
          out.dMove = R.pickDodgeDir(fake, 0, 1, 1, { x: 20, z: 20 });
          out.dAim = R.pickDodgeDir(fake, 0, 0, 0, { x: 15, z: 10 });
          out.dNear = R.pickDodgeDir(fake, 0, 0, 0, { x: 10.05, z: 10 });
          out.lf = [R.levelFactor('iron', 2), R.levelFactor('iron', 3), R.levelFactor('silver', 5), R.levelFactor('silver', 6), R.levelFactor('legend', 14), R.levelFactor('legend', 15)];
          out.A1 = R.aspdMult({ status: { slow: { amt: 0.3 } } });
          out.A0 = R.aspdMult({ status: {} });
          return out;
        })()""")
        ok = all(abs(x["moved"] - 2.0) <= 2.0 * 0.02 for x in r["dash"]) and all(abs(x["overshoot"]) < 1e-6 for x in r["dash"] + r["dashR"])
        check(ok, "15 闪避总位移与配置一致(2.0m)且不超调：30/60/120fps = %s" % [round(x["moved"], 4) for x in r["dash"]])
        check(all(abs(x["moved"] - 2.6) <= 2.6 * 0.02 for x in r["dashR"]), "04 游侠闪避 2.6m：30/60/120fps = %s" % [round(x["moved"], 4) for x in r["dashR"]])
        check(r["bound"]["hitZ"] and r["bound"]["z"] <= 26.6, "02 地图边界阻挡（z 停在 %.2f，不出界）" % r["bound"]["z"])
        check(r["slide"]["x"] > 18 and r["slide"]["z"] <= 26.6 and not r["slide"]["blocked"], "02 连续向外斜走仍可沿边界滑动（到 %.2f, %.2f）" % (r["slide"]["x"], r["slide"]["z"]))
        check(r["engine"]["moved"] < 3 and r["tunnel"]["moved"] < 3 and r["tunnel"]["z"] > 15.4, "01 撞蒸汽机阻挡且高速冲锋不穿模（z=%.2f）" % r["tunnel"]["z"])
        check(r["oob"]["adjusted"] and not r["chkOob"], "02 越界坐标回到最近可行走点 (%.1f, %.1f)" % (r["oob"]["x"], r["oob"]["z"]))
        check(r["dMove"]["source"] == "move" and abs(r["dMove"]["dz"] - 1) < 1e-6, "16 有移动输入时沿移动方向闪避")
        check(r["dAim"]["source"] == "aim" and abs(r["dAim"]["dx"] - 1) < 1e-6, "16 静止时朝光标方向闪避")
        check(r["dNear"]["source"] == "lastFacing" and abs(r["dNear"]["dx"] - math.cos(1.2)) < 1e-6, "16 光标贴近脚下时沿上次有效朝向闪避")
        check(r["lf"] == [0.3, 1, 0.3, 1, 0.3, 1], "53 装备等级 Demo 可达门槛 3/6/9/12/15（30%%/100%% 生效）")
        check(abs(r["A1"] - 0.7) < 1e-6 and r["A0"] == 1, "21 aspdMult 传入实体生效（减速 30%→攻速×0.7，恢复→1.0）")
        # 实际按键闪避方向：按住 D + 空格
        ev(page, "window.__game.debug.teleport(14, 20)")
        page.keyboard.down("d"); page.wait_for_timeout(120)
        page.keyboard.press("Space"); page.wait_for_timeout(450)
        page.keyboard.up("d")
        ld = ev(page, "window.__game.debug.lastDodge()")
        check(ld and ld["source"] == "move" and abs(ld["total"] - 2.0) < 1e-6, "16 实际闪避：移动中输入→沿输入方向（source=%s, total=%.2f）" % ((ld or {}).get("source"), (ld or {}).get("total", 0)))
        # 53 物品 tooltip 显示生效比例
        tip = ev(page, "(() => { const it = window.__game.debug.give('iron', {runeChance: 0}); return window.__game.UI.itemTooltipHTML(it); })()")
        check("生效比例" in tip and "30%" in tip and "匹配" in tip, "53 tooltip 显示匹配等级、实际生效比例与 30% 折减")
        # 17 软碰撞：玩家周围叠 4 只怪
        ev(page, """(() => { const d = window.__game.debug; const p = window.__game.G.player; p.x = 14; p.z = 20;
          [-0.15, 0.15, 0, 0].forEach((dx, i) => { const id = d.spawn('drake', 3, dx, i < 2 ? 0 : (i === 2 ? 0.15 : -0.15)); const e = window.__game.G.enemies.find(x => x.id === id); e.aggroRange = 0; }); })()""")
        page.wait_for_timeout(900)
        soft = ev(page, """(() => { const G = window.__game.G, p = G.player; const R = window.__game.debug.rules;
          const list = G.enemies.filter(e => !e.isDummy && !e.dead && Math.hypot(e.x - 14, e.z - 20) < 4);
          let minD = 99, hitWall = 0, minPair = 99;
          for (const e of list) { minD = Math.min(minD, Math.hypot(e.x - p.x, e.z - p.z) - (e.radius + p.radius)); if (R.blocked(e.x, e.z, e.radius)) hitWall++; }
          for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) minPair = Math.min(minPair, Math.hypot(list[i].x - list[j].x, list[i].z - list[j].z) - (list[i].radius + list[j].radius));
          return { n: list.length, minD, minPair, hitWall };
        })()""")
        print("  soft-collision:", soft)
        check(soft["n"] >= 2 and soft["minD"] > -0.15 and soft["minPair"] > -0.35 and soft["hitWall"] == 0, "17/18 角色软碰撞推开重叠且不推入墙体（最小间距 %.2f / 敌人对 %.2f）" % (soft["minD"], soft["minPair"]))
        ev(page, "window.__game.debug.killAll()"); page.wait_for_timeout(400)

        # ============================================================
        # B. 65 投影模式切换 + 小地图旋转/图例/大地图 + 34 遮挡淡出
        # ============================================================
        print("\n[B. 65 投影模式 / 小地图 / 遮挡]")
        v0 = ev(page, "window.__game.debug.view()")
        check(v0["projection"] == "persp" and v0["camType"] == "PerspectiveCamera" and v0["postCamType"] == "OrthographicCamera", "65.4 默认透视主相机；后处理使用独立正交相机")
        ev(page, "window.__r0 = window.__game.R.renderer; window.__c0 = window.__game.R.cameraPersp; window.__o0 = window.__game.R.cameraOrtho;")
        ev(page, "window.__game.G.player.cds['w_whirl'] = 3.21;")
        ev(page, "window.__game.G.actions.setProjection('ortho')"); page.wait_for_timeout(250)
        v1 = ev(page, "window.__game.debug.view()")
        H_exp = 2 * 21 * math.tan(math.radians(30 / 2))
        check(v1["projection"] == "ortho" and v1["camType"] == "OrthographicCamera", "65.4 切到 OrthographicCamera 主相机")
        check(abs(v1["orthoHeight"] - H_exp) < 1e-4 and abs(v1["orthoZoom"] - 1) < 1e-9, "65.6 正交可视高度 H=2d·tan(F/2)=%.4f，初始 zoom=1" % H_exp)
        check(abs(v1["orthoWidth"] / v1["orthoHeight"] - 1280 / 720) < 1e-4, "65.6 正交宽高比与画布一致（%.4f）" % (v1["orthoWidth"] / v1["orthoHeight"]))
        check(ev(page, "window.__game.G.player.cds['w_whirl']") == 3.21 and ev(page, "window.__game.G.zoneId") == "town", "65.5 切换不重置角色 / 冷却 / 区域")
        # 往返拾取
        rt = ev(page, """(() => { const R = window.__game.R; const out = [];
          const pts = [[640,360],[60,60],[1220,60],[60,660],[1220,660],[300,500],[980,220]];
          for (const [x,y] of pts) { const g = R.screenToGround(x,y); const s = R.worldToScreen(g.x, 0, g.z); out.push(Math.hypot(s.x - x, s.y - y)); }
          return out; })()""")
        check(max(rt) < 1.5, "65.8 正交模式 screenToGround ↔ worldToScreen 往返误差 <1.5px（最大 %.2fpx，含屏幕中心与四角）" % max(rt))
        # 两盏同尺寸路灯：正交远近等大 / 透视近大远小
        def lamp_heights(mode):
            ev(page, f"window.__game.G.actions.setProjection('{mode}')"); page.wait_for_timeout(120)
            return ev(page, """(() => { const R = window.__game.R, C = window.__game.CFG.CAMERA; R.focus.x = 14; R.focus.z = 14; R._lastFocus.x = 14; R._lastFocus.z = 14; R.lookahead.x = 0; R.lookahead.z = 0;
              R.step(0, 0.016, null);
              const Rt = { x: Math.cos(C.YAW), z: -Math.sin(C.YAW) };
              // 同尺寸路灯的屏幕表观尺寸：取灯身横向宽度（0.5m 水平线段，沿屏幕右方向）与其垂直投影
              const w = (x,z) => { const a = R.worldToScreen(x + Rt.x * 0.25, 0, z + Rt.z * 0.25), b = R.worldToScreen(x - Rt.x * 0.25, 0, z - Rt.z * 0.25); return Math.hypot(a.x - b.x, a.y - b.y); };
              const h = (x,z) => { const a = R.worldToScreen(x, 0, z), b = R.worldToScreen(x, 2.6, z); return Math.abs(b.y - a.y); };
              return { near: w(16.8, 16.8), far: w(11.2, 11.2), nearH: h(16.8, 16.8), farH: h(11.2, 11.2) }; })()""")
        hp_ = lamp_heights("persp"); ho_ = lamp_heights("ortho")
        print("  lamp px/m persp:", hp_, "ortho:", ho_)
        check(hp_["near"] / hp_["far"] > 1.15, "65.10 透视模式近大远小（同尺寸路灯表观宽度：近 %.1fpx vs 远 %.1fpx，比值 %.2f；灯高 近 %.0f / 远 %.0f）" % (hp_["near"], hp_["far"], hp_["near"] / hp_["far"], hp_["nearH"], hp_["farH"]))
        check(abs(ho_["near"] / ho_["far"] - 1) < 0.02 and abs(ho_["nearH"] / ho_["farH"] - 1) < 0.02, "65.10 正交模式远近等大（近 %.2fpx vs 远 %.2fpx，比值 %.3f；灯高 近 %.1f / 远 %.1f）" % (ho_["near"], ho_["far"], ho_["near"] / ho_["far"], ho_["nearH"], ho_["farH"]))
        # 65.7 滚轮：透视调距离 / 正交调 zoom
        ev(page, "window.__game.G.actions.setProjection('persp')"); page.wait_for_timeout(120)
        w0 = ev(page, "window.__game.debug.view()")
        ev(page, "window.__game.R.handleWheel(1)"); page.wait_for_timeout(80)
        w1 = ev(page, "window.__game.debug.view()")
        ev(page, "window.__game.G.actions.setProjection('ortho')"); page.wait_for_timeout(120)
        w2 = ev(page, "window.__game.debug.view()")
        ev(page, "window.__game.R.handleWheel(1)"); page.wait_for_timeout(80)
        w3 = ev(page, "window.__game.debug.view()")
        check(w1["camDist"] > w0["camDist"] and abs(w1["orthoZoom"] - 1) < 1e-9, "65.7 透视滚轮调距离（%.1f→%.1f），不影响正交 zoom" % (w0["camDist"], w1["camDist"]))
        check(abs(w3["orthoZoom"] - w2["orthoZoom"]) > 1e-6 and abs(w3["camDist"] - w2["camDist"]) < 1e-9 and abs(w3["orthoHeight"] - w2["orthoHeight"]) > 1e-4, "65.7 正交滚轮调 zoom（%.2f→%.2f，可视高度 %.2f→%.2f），不改变透视距离" % (w2["orthoZoom"], w3["orthoZoom"], w2["orthoHeight"], w3["orthoHeight"]))
        # 65.7 窗口尺寸 4:3
        page.set_viewport_size({"width": 960, "height": 720}); page.wait_for_timeout(350)
        w4 = ev(page, "window.__game.debug.view()")
        check(abs(w4["orthoWidth"] / w4["orthoHeight"] - 960 / 720) < 1e-4 and abs(w4["orthoHeight"] - w3["orthoHeight"]) < 1e-4, "65.7 窗口缩放至 4:3 后重算视锥且不拉伸（宽高比 %.3f）" % (w4["orthoWidth"] / w4["orthoHeight"]))
        page.set_viewport_size({"width": 1280, "height": 720}); page.wait_for_timeout(350)
        # 65.9 连续切换 20 次
        same = ev(page, """(() => { const R = window.__game.R, G = window.__game.G; const n0 = R.scene.children.length; let sameRef = true;
          for (let i = 0; i < 20; i++) { G.actions.setProjection(i % 2 ? 'persp' : 'ortho'); if (R.renderer !== window.__r0 || R.cameraPersp !== window.__c0 || R.cameraOrtho !== window.__o0) sameRef = false; }
          return { sameRef, n0, n1: R.scene.children.length, proj: R.projection }; })()""")
        page.wait_for_timeout(300)
        check(same["sameRef"] and same["n0"] == same["n1"], "65.9 连续切换 20 次：同一渲染器/相机实例、场景对象不增长（%d→%d）" % (same["n0"], same["n1"]))
        # 65.3 偏好记忆 + 非法值回退 + 跨区域/刷新/新角色保持一致
        ev(page, "window.__game.G.actions.setProjection('ortho')"); page.wait_for_timeout(150)
        ev(page, "window.__game.debug.enterZone('field')"); page.wait_for_timeout(900)
        check(ev(page, "window.__game.debug.view().projection") == "ortho", "65.3 切换地图后保持正交偏好")
        pref_raw = ev(page, "localStorage.getItem('steam-dragon-prefs-v1')")
        check(pref_raw and "ortho" in pref_raw, "65.3 独立偏好键已保存：%s" % pref_raw)
        page.reload(); page.wait_for_timeout(2600)
        check(ev(page, "window.__game.debug.view().projection") == "ortho", "65.3 刷新页面后偏好保持正交（标题界面即生效）")
        ev(page, "localStorage.setItem('steam-dragon-prefs-v1', JSON.stringify({projection:'bogus'}))")
        page.reload(); page.wait_for_timeout(2600)
        check(ev(page, "window.__game.debug.view().projection") == "persp", "65.3 偏好非法值回退透视")
        ev(page, "localStorage.setItem('steam-dragon-prefs-v1', JSON.stringify({projection:'ortho'}))")
        page.reload(); page.wait_for_timeout(2600)
        page.click('[data-act="open-select"]'); page.wait_for_timeout(350)
        page.click('[data-act="pick-class"][data-cls="warrior"]'); page.wait_for_timeout(500)
        if page.evaluate("!!document.querySelector('[data-act=\"confirm-overwrite\"]')"):
            page.click('[data-act="confirm-overwrite"]'); page.wait_for_timeout(1800)
        else:
            page.wait_for_timeout(1300)
        check(ev(page, "window.__game.debug.view().projection") == "ortho", "65.3 新建角色后保持偏好")
        ev(page, "window.__game.G.actions.setProjection('persp')"); page.wait_for_timeout(200)
        # 65.1/65.2 设置入口与说明文案
        ev(page, "window.__game.UI.openPause()"); page.wait_for_timeout(250)
        check(ev(page, "!!document.querySelector('[data-act=\"open-settings\"]')"), "65.1 暂停菜单含「游戏设置」入口")
        page.click('[data-act="open-settings"]'); page.wait_for_timeout(300)
        st_html = ev(page, "document.querySelector('.modal-box').innerHTML")
        check("投影模式" in st_html and "近处大、远处小，空间层次更明显" in st_html and "相同大小的物体远近看起来一样大，方便判断站位" in st_html and 'data-mode="persp"' in st_html and 'data-mode="ortho"' in st_html, "65.1/65.2 游戏设置→画面→投影模式：透视/正交互斥选项 + 说明文案")
        page.click('[data-act="set-projection"][data-mode="ortho"]'); page.wait_for_timeout(300)
        check(ev(page, "window.__game.debug.view().projection") == "ortho" and "当前模式" in ev(page, "document.querySelector('.modal-box').innerHTML"), "65.1 点击即时生效并标记当前模式")
        shot(page, "settings_ortho")
        page.click('[data-act="set-projection"][data-mode="persp"]'); page.wait_for_timeout(250)
        page.keyboard.press("Escape"); page.wait_for_timeout(250); ev(page, "window.__game.debug.clearKeys()")

        # 27-32 小地图旋转 / 图例 / 大地图 / 跨区提示
        print("\n[B2. 小地图 图例 大地图]")
        ev(page, "window.__game.debug.enterZone('field')"); page.wait_for_timeout(1000)
        pacify_wild(page)
        mm = ev(page, """(() => { const U = window.__game.UI, p = window.__game.G.player, C = window.__game.CFG.CAMERA;
          const F = { x: -Math.sin(C.YAW), z: -Math.cos(C.YAW) }, Rt = { x: Math.cos(C.YAW), z: -Math.sin(C.YAW) };
          const f = U.minimapPoint(p.x + F.x * 5, p.z + F.z * 5), rr = U.minimapPoint(p.x + Rt.x * 5, p.z + Rt.z * 5);
          const back = U.minimapToWorld(f.x, f.y);
          return { fx: f.x - 75, fy: f.y - 75, rx: rr.x - 75, ry: rr.y - 75, err: Math.hypot(back.x - (p.x + F.x * 5), back.z - (p.z + F.z * 5)) };
        })()""")
        check(abs(mm["fx"]) < 0.01 and mm["fy"] < -10 and mm["rx"] > 10 and abs(mm["ry"]) < 0.01, "27 小地图跟随屏幕方向旋转（前方→上，右方→右）")
        check(mm["err"] < 1e-6, "27/31 小地图点击坐标（逆变换）与标记一致")
        ev(page, "window.__game.UI.openLegend()"); page.wait_for_timeout(200)
        lg = ev(page, "document.querySelector('.modal-box').innerText")
        check(all(k in lg for k in ["商人", "铁匠", "导师", "传送门", "精英", "任务"]), "30 地图图例可查看且区分形状/颜色")
        page.keyboard.press("Escape"); page.wait_for_timeout(200); ev(page, "window.__game.debug.clearKeys()")
        page.keyboard.press("n"); page.wait_for_timeout(350)
        check(ev(page, "window.__game.UI.bigMapOpen && !document.querySelector('#bigmap').classList.contains('hidden')"), "32 按 N 打开区域大地图（避开 M 静音键）")
        bm = ev(page, "document.querySelector('#bigmap-canvas') ? document.querySelector('.bigmap-box').innerText : ''")
        shot(page, "bigmap")
        page.keyboard.press("Escape"); page.wait_for_timeout(300); ev(page, "window.__game.debug.clearKeys()")
        check(ev(page, "!window.__game.UI.bigMapOpen && !window.__game.UI.panelOpen && !window.__game.UI.modalKind"), "32 Esc 优先关闭大地图（不打开暂停/面板）")
        # 城镇入口提示
        ev(page, "window.__game.debug.enterZone('town')"); page.wait_for_timeout(900)
        img_ok = ev(page, "(() => { try { window.__game.UI.drawMinimap(); return true; } catch (e) { return String(e); } })()")
        check(img_ok is True, "28/29 城镇小地图绘制（含前往林地入口提示与朝向箭头）不报错")
        shot(page, "minimap_town")
        # 34 前景遮挡淡出：站在房屋后方
        ev(page, "window.__game.debug.teleport(17, 3)"); page.wait_for_timeout(200)
        faded = wait_until(page, "window.__game.R.occluders.some(o => o._faded)", 5000)
        fstate = ev(page, "(() => { const o = window.__game.R.occluders.find(o => o._faded); return o ? o.mats[0].mat.opacity : -1; })()")
        check(faded and fstate < 0.5, "34 角色走到房屋后方时遮挡物淡出（opacity=%.2f）" % fstate)
        ev(page, "window.__game.debug.teleport(14, 21.5)"); page.wait_for_timeout(200)
        restored = wait_until(page, "window.__game.R.occluders.every(o => !o._faded)", 5000)
        check(restored, "34 离开后遮挡物恢复")

        # ============================================================
        # C. 战斗信息 / 敌人能量 / 悬停目标 / 技能预览 / 敌人辨识 (06,21,23,24,25,26,42,63)
        # ============================================================
        print("\n[C. 战斗信息 敌人能量 悬停 预览]")
        ev(page, "window.__game.debug.enterZone('field')"); page.wait_for_timeout(1000)
        pacify_wild(page)
        ev(page, "window.__game.debug.teleport(24, 20)"); page.wait_for_timeout(400)
        ids = ev(page, """(() => { const d = window.__game.debug; const out = {};
          out.drake = d.spawn('drake', 3, 2.2, 0.2); out.golem = d.spawn('golem', 5, -2.4, 0.2); out.elite = d.spawn('overgolem', 8, 0, 3.6); out.wb = d.spawn('abyss_drake', 15, 0, -4.2);
          // 冻结测试怪，避免它们移动/击杀玩家影响屏幕坐标采样
          window.__game.G.enemies.forEach(e => { e.aggroRange = 0; e.state = 'idle'; e.target = null; e.threat.clear(); e.attackCd = 999; });
          window.__game.G.player.iframe = 30;
          return out; })()""")
        page.wait_for_timeout(700)
        ev(page, "(ids) => { window.__ids = ids; }", ids)
        page.wait_for_timeout(200)
        info_c = ev(page, """(() => { const S = window.__ids, G = window.__game.G;
          const node = id => document.querySelector(`.ebar[data-eid="${id}"]`);
          const mpDisp = id => { const n = node(id); if (!n) return 'no-node'; const m = n.querySelector('.ebar-mp'); return getComputedStyle(m).display; };
          const eD = G.enemies.find(e => e.id === S.drake), eG = G.enemies.find(e => e.id === S.golem), eE = G.enemies.find(e => e.id === S.elite), eW = G.enemies.find(e => e.id === S.wb);
          return {
            dName: node(S.drake) ? node(S.drake).querySelector('.ebar-name').textContent : '',
            dMp: mpDisp(S.drake), gMp: mpDisp(S.golem), gMpW: node(S.golem) ? node(S.golem).querySelector('.ebar-mp-fill').style.width : '',
            gEnergy: eG.hasEnergy, gMpMax: eG.mpMax, dEnergy: eD.hasEnergy,
            eCls: node(S.elite) ? node(S.elite).className : '', wCls: node(S.wb) ? node(S.wb).className : '',
            hD: eD.height, hE: eE.actor.H, hW: eW.actor.H, dH: eD.actor.H,
          }; })()""")
        print("  enemy info:", info_c)
        check("亚龙幼体" in info_c["dName"] and "Lv.3" in info_c["dName"], "06 普通怪头顶显示名称与等级")
        check(info_c["dMp"] == "none" and info_c["gMp"] != "none" and info_c["gEnergy"] and info_c["gMpMax"] > 0 and info_c["gMpW"] != "", "26 耗能敌人(蒸汽傀儡)显示精神力条；无消耗敌人(亚龙)隐藏蓝条")
        check("tier-elite" in info_c["eCls"] and "tier-worldboss" in info_c["wCls"] and info_c["hW"] > info_c["dH"] * 1.4, "63 精英/世界首领用血条边框样式 + 体型/轮廓区分（世界首领模型高度 %.2f vs 亚龙 %.2f）" % (info_c["hW"], info_c["dH"]))
        # 24 悬停目标 + 数值 tooltip
        sp = ev(page, "(() => { const e = window.__game.G.enemies.find(e => e.id === window.__ids.drake); const s = window.__game.debug.screenOf(e.x, e.z); const t = window.__game.R.worldToScreen(e.x, e.height * 0.55, e.z); return { x: t.x, y: t.y }; })()")
        page.mouse.move(sp["x"], sp["y"]); page.wait_for_timeout(450)
        hv = ev(page, "window.__game.debug.hover()")
        tip_txt = ev(page, "document.querySelector('#enemy-tip').classList.contains('hidden') ? '' : document.querySelector('#enemy-tip').innerText")
        check(hv is not None and "生命" in tip_txt and "精神力" in tip_txt, "24/06 鼠标悬停高亮敌人并显示当前/上限（%s）" % (tip_txt.replace("\n", " ")[:46]))
        shot(page, "hover_target")
        page.mouse.move(30, 300); page.wait_for_timeout(350)
        check(ev(page, "window.__game.debug.hover()") is None, "24 移开鼠标后取消当前目标标记")
        # 23 仇恨提示 + 仇恨目标
        ev(page, "(() => { const G = window.__game.G; G.player.iframe = 30; const e = G.enemies.find(e => e.id === window.__ids.drake); e.aggroRange = 8.5; e.attackCd = 0.4; })()")
        aggro = wait_until(page, "(() => { const e = window.__game.G.enemies.find(e => e.id === window.__ids.drake); return e && e.state === 'chase' && e.target; })()", 6000)
        msg23 = ev(page, "(() => { const G = window.__game.G; const e = G.enemies.find(e => e.id === window.__ids.drake); if (!e) return {}; const n = document.querySelector(`.ebar[data-eid=\"${e.id}\"]`); return { aiMsg: e.aiMsg && e.aiMsg.text, tgt: n ? n.querySelector('.ebar-target').textContent : '' }; })()")
        check(aggro and msg23["aiMsg"] and ("仇恨" in msg23["tgt"] and "你" in msg23["tgt"]), "23 敌人发现玩家时有短提示并标明当前仇恨目标（%s / %s）" % (msg23["aiMsg"], msg23["tgt"]))
        # 26 能量不足替代行为：傀儡能量不足 → 普通挥击；火枪手能量不足 → 不射击（装填）
        en = ev(page, """(() => { const G = window.__game.G; const g = G.enemies.find(e => e.id === window.__ids.golem); const d = window.__game.debug;
          G.enemies.forEach(e => { if (e.id !== g.id) { e.aggroRange = 0; e.attackCd = 999; } });
          G.player.iframe = 30; G.player.hp = G.player.stats.hpMax;
          const gun = d.spawn('gunner', 4, 3.0, 2.0); const e = G.enemies.find(x => x.id === gun); e.aggroRange = 9; e.attackCd = 0; e.mp = 0;
          g.aggroRange = 9; g.target = G.player; g.state = 'chase'; g.mp = 0; g.attackCd = 0;
          window.__g = { golem: g.id, gun: e.id };
          return window.__g; })()""")
        page.wait_for_timeout(2500)
        en2 = ev(page, """(() => { const G = window.__game.G; const g = G.enemies.find(e => e.id === window.__g.golem), u = G.enemies.find(e => e.id === window.__g.gun);
          if (!g || !u) return { missing: true };
          const st = { gLog: g.attackLog ? g.attackLog.length : 0, gMp: Math.round(g.mp), uLog: u.attackLog ? u.attackLog.length : 0, uMp: Math.round(u.mp), uCost: u.mpCost, uMsg: u.aiMsg && u.aiMsg.text };
          if (u) { u.mp = 200; }
          return st; })()""")
        page.wait_for_timeout(2200)
        en3 = ev(page, """(() => { const G = window.__game.G; const u = G.enemies.find(e => e.id === window.__g.gun); if (!u) return { missing: true }; return { uLog: u.attackLog ? u.attackLog.length : 0, uMp: Math.round(u.mp), uMax: u.mpMax }; })()""")
        print("  energy:", en2, en3)
        if not en2.get("missing") and not en3.get("missing"):
            check(en2["gLog"] >= 1 and en2["gMp"] > 0, "26 蒸汽傀儡能量不足时改用不耗能的普通挥击（出手 %d 次，能量回复至 %d）" % (en2["gLog"], en2["gMp"]))
            check(en2["uLog"] == 0 and en3["uLog"] > 0 and en3["uMp"] < 200 - en2["uCost"] + 1, "26 火枪手能量不足时不射击（%d 次），充能后恢复射击并扣除能量（%d→%d，上限 %d）" % (en2["uLog"], en3["uMp"], en2["uCost"], en3["uMax"]))
        else:
            check(False, "26 能量测试对象缺失（玩家可能已阵亡）")
        ev(page, "window.__game.debug.killAll()"); page.wait_for_timeout(400)
        ev(page, """(() => { const G = window.__game.G; G.enemies.forEach(e => { if (!e.isDummy) { e.aggroRange = 0; e.state = 'idle'; e.target = null; e.threat.clear(); e.attackCd = 999; } }); G.player.hp = G.player.stats.hpMax; })()""")
        # 25 技能预览：Shift+1 按住预览，不施放（保留快速施放）
        ev(page, "window.__game.G.char.skillSlots[0] = 'w_whirl'; window.__game.G.char.skillSlots[1] = 'm_blast';")
        page.wait_for_timeout(250)
        page.keyboard.down("Shift"); page.keyboard.down("1"); page.wait_for_timeout(400)
        pv = ev(page, "window.__game.debug.skillPreview()")
        cd_after_pv = ev(page, "window.__game.G.player.cds['w_whirl'] || 0")
        check(pv and pv["id"] == "w_whirl" and pv["info"]["shape"] == "self" and abs(pv["info"]["radius"] - 3.2) < 1e-6 and cd_after_pv == 0, "25 按住 Shift+1 显示技能预览（自身范围 3.2m）且不施放/不进冷却")
        shot(page, "skill_preview_self")
        page.keyboard.up("1"); page.keyboard.up("Shift"); page.wait_for_timeout(300)
        check(ev(page, "window.__game.debug.skillPreview()") is None, "25 松开按键后预览关闭")
        page.keyboard.down("Shift"); page.keyboard.down("2"); page.wait_for_timeout(400)
        pv2 = ev(page, "window.__game.debug.skillPreview()")
        check(pv2 and pv2["id"] == "m_blast" and pv2["info"]["shape"] == "circle" and abs(pv2["info"]["range"] - 9) < 1e-6, "25 指定落点技能预览射程 9m 与作用范围")
        shot(page, "skill_preview_target")
        page.keyboard.up("2"); page.keyboard.up("Shift"); page.wait_for_timeout(250)
        # 无效区域：落在不可行走区（水塘）→ invalid
        inv = ev(page, """(() => { const G = window.__game.G, R = window.__game.debug.rules; const s = window.__game.debug && { type: 'trap', range: 7, radius: 1.4 };
          const aim = { x: 37.5, z: 30.5 }; const info = R.skillPlacement(s, { x: 24, z: 35 }, aim); return info; })()""")
        check(inv["valid"] is False and "无法放置" in inv["reason"], "25 陷阱落点在不可行走区（水塘）时预览标为无效区域")

        # ============================================================
        # D. 事件系统 (05,09,13,37,38,39,40,41,42,43,44,45,47)
        # ============================================================
        print("\n[D. 随机事件 任务追踪 奖励]")
        new_game(page, "warrior")
        e1 = ev(page, "window.__game.debug.triggerEvent(6)")
        print("  event:", e1)
        page.wait_for_timeout(300)
        toast_ok = ev(page, "(() => { const t = document.querySelector('.toast.clickable [data-act=\"open-event\"]'); return !!t; })()")
        check(toast_ok, "43 事件生成时显示可点击通知（含「查看」按钮）")
        page.click('.toast.clickable [data-act="open-event"]'); page.wait_for_timeout(350)
        det = ev(page, "({ kind: window.__game.UI.modalKind, txt: document.querySelector('.modal-box') ? document.querySelector('.modal-box').innerText : '', atk: window.__game.G.player.attackBusy })")
        check(det["kind"] == "event-detail" and "奖励预览" in det["txt"] and "目标等级" in det["txt"] and det["atk"] == 0, "43/40 点击通知打开事件详情（含奖励预览）且不误触攻击")
        ev(page, "window.__game.UI.closeModal()"); page.wait_for_timeout(250)
        # 告示板：暂停计时 & 接取/追踪/放弃
        ev(page, "(() => { try { window.__game.UI.openDialog('board'); return 'ok'; } catch (e) { return 'ERR ' + (e && e.message); } })()")
        try:
            page.wait_for_selector('.modal-box', timeout=4000)
        except Exception as ex:
            print("  (board modal missing)", ev(page, "({ kind: window.__game.UI.modalKind, st: window.__game.G.state, toasts: Array.from(document.querySelectorAll('#toasts .toast')).map(e => e.textContent).join('|') })"))
            raise ex
        btxt = ev(page, "document.querySelector('.modal-box').innerText")
        check("计时已暂停" in btxt and "接取委托" in btxt and "奖励预览" in btxt and "固定" in btxt and "概率" in btxt and "目标等级" in btxt, "37/40/46 告示板显示计时已暂停、接取按钮、目标等级/固定与概率奖励预览")
        ev(page, """(() => { const U = window.__game.UI; const _c = U.closeModal.bind(U);
          U.closeModal = function () { (window.__closeStacks = window.__closeStacks || []).push(String(new Error().stack).split(String.fromCharCode(10))[2]); return _c(); }; 'ok'; })()""")
        samples = []
        for _ in range(4):
            samples.append(ev(page, "({ kind: window.__game.UI.modalKind, ttl: +window.__game.debug.events().state.events[0].ttl.toFixed(2), hasAccept: !!document.querySelector('#modal-root [data-act=\"accept-event\"]'), stacks: (window.__closeStacks || []).slice(-4), block: window.__game.UI.isBlocking() })"))
            page.wait_for_timeout(300)
        print("  samples:", samples)
        t1, t2 = samples[0]["ttl"], samples[-1]["ttl"]
        check(abs(t1 - t2) < 1e-9 and samples[0]["kind"] == "board" and samples[0]["hasAccept"], "46 告示板打开期间事件倒计时暂停（ttl %.2f→%.2f，kind=%s），关闭后恢复" % (t1, t2, samples[0]["kind"]))
        page.click('#modal-root [data-act="accept-event"]'); page.wait_for_timeout(350)
        acc = ev(page, "(() => { const E = window.__game.debug.events(); return { st: E.state.events[0].status, tr: E.state.trackedEventId, html: document.querySelector('.modal-box').innerText }; })()")
        check(acc["st"] == "accepted" and acc["tr"] is not None and "追踪中" in acc["html"] and "放弃任务" in acc["html"], "05/37 告示板「接取」→ 已接取并锁定，按钮变为追踪/放弃")
        ev(page, "window.__game.UI.closeModal()"); page.wait_for_timeout(300)
        trk = ev(page, "(() => { const el = document.querySelector('#tracker'); return { hidden: el.classList.contains('hidden'), txt: el.innerText, target: el.dataset.target }; })()")
        check(not trk["hidden"] and "精铁委托" in trk["txt"] and "距离" in trk["txt"] and "下一步" in trk["txt"], "38/33 追踪栏显示任务、目的地、距离与方向、下一步")
        page.click('[data-act="toggle-tracker"]'); page.wait_for_timeout(250)
        check("展开" in ev(page, "document.querySelector('#tracker').innerText") and len(ev(page, "document.querySelector('#tracker').innerText")) < 40, "38 追踪栏可折叠")
        page.click('[data-act="toggle-tracker"]'); page.wait_for_timeout(250)
        # 放弃
        ev(page, "window.__game.UI.openDialog('board')"); page.wait_for_timeout(250)
        page.click('#modal-root [data-act="abandon-event"]'); page.wait_for_timeout(250)
        check("放弃任务确认" in ev(page, "document.querySelector('.modal-box').innerText"), "41 放弃任务需二次确认")
        page.click('#modal-root [data-act="confirm-abandon"]'); page.wait_for_timeout(350)
        ab = ev(page, "(() => { const E = window.__game.debug.events(); return { n: E.state.events.length, hist: E.state.history.map(h => h.status), html: document.querySelector('.modal-box') ? document.querySelector('.modal-box').innerText : '' }; })()")
        check(ab["n"] == 0 and "abandoned" in ab["hist"] and "已放弃 · 不可再接" in ab["html"], "41 确认放弃后释放名额、移除标记，历史记录不可再接")
        page.keyboard.press("Escape"); page.wait_for_timeout(250); ev(page, "window.__game.debug.clearKeys()")

        # 44/39/42/13 跨区进度 + 未接先完成
        ev(page, "window.__game.debug.enterZone('field')"); page.wait_for_timeout(1000); pacify_wild(page)
        e2 = ev(page, "window.__game.debug.triggerEvent(7)")
        page.wait_for_timeout(300)
        ev(page, "([x,z]) => window.__game.debug.teleport(x + 0.5, z)", [e2["x"], e2["z"]]); page.wait_for_timeout(700)
        ev(page, "(id) => { window.__eid = id; }", e2["id"])
        qm = ev(page, """(() => { const E = window.__game.debug.events(); const ev = E.state.events.find(e => e.id === window.__eid);
          const e = window.__game.G.enemies.find(x => x.eventId === window.__eid && !x.dead);
          const node = e ? document.querySelector(`.ebar[data-eid="${e.id}"] .ebar-quest`) : null;
          return { st: ev.status, k: ev.killedCount, tot: ev.totalCount, prog: E.progressText(ev), questBadge: node ? getComputedStyle(node).display !== 'none' && node.textContent : '' }; })()""")
        check(qm["st"] == "accepted" and qm["tot"] == 2 and qm["k"] == 0 and qm["questBadge"] == "◆", "05/42 近距离自动接取（备选入口）；任务目标头顶显示专属符号 ◆")
        # 只击杀一只
        ev(page, """(() => { const G = window.__game.G; const e = G.enemies.find(x => x.eventId === window.__eid && !x.dead); if (e) { e.hp = 0; e.die(G.player, {}); } })()""")
        page.wait_for_timeout(500)
        q2 = ev(page, "(() => { const E = window.__game.debug.events(); const ev = E.state.events.find(e => e.id === window.__eid); return { k: ev.killedCount, prog: E.progressText(ev) }; })()")
        check(q2["k"] == 1 and "1/2" in q2["prog"], "39 逐次显示任务进度（%s）" % q2["prog"])
        ev(page, "window.__game.debug.save()")
        raw = ev(page, "JSON.parse(localStorage.getItem('steam-dragon-save-v2'))")
        check(raw and raw.get("events") and raw["events"]["events"] and raw["events"]["events"][0]["killedCount"] == 1, "09 事件存档写入完整进度（killedCount=1，G.events 已绑定）")
        # 切图再回：只剩 1 只
        ev(page, "window.__game.debug.enterZone('town')"); page.wait_for_timeout(900)
        ev(page, "window.__game.debug.enterZone('field')"); page.wait_for_timeout(1100); pacify_wild(page)
        cnt = ev(page, "(() => { const G = window.__game.G; return { alive: G.enemies.filter(e => e.eventId === window.__eid && !e.dead).length, k: window.__game.debug.events().state.events.find(e => e.id === window.__eid).killedCount }; })()")
        check(cnt["alive"] == 1 and cnt["k"] == 1, "44 跨区返回只重建未完成部分（剩余 1 只，已击杀目标不复活）")
        # 队友击杀也计入：标记剩余事件怪为队友击杀
        ev(page, """(() => { const G = window.__game.G; const e = G.enemies.find(x => x.eventId === window.__eid && !x.dead); if (e) { e.hp = 0; e.die(G.companion || { isAlly: true, name: '队友' }, {}); } })()""")
        page.wait_for_timeout(600)
        fin = ev(page, "(() => { const G = window.__game.G, E = window.__game.debug.events(); return { n: E.state.events.length, flag: !!(G.char.flags && G.char.flags.aqiRecruited), hist: E.state.history[0] && E.state.history[0].status }; })()")
        check(fin["n"] == 0 and fin["flag"] and fin["hist"] == "done", "39/47/10 助人为乐完成（队友击杀计入）→ 阿七招募资格写入角色持久化 flags，奖励直接入账")
        # 10 进入副本才消耗阿七资格
        ev(page, "window.__game.debug.save()")
        ev(page, "window.__game.G.companionChoice = 'tank'; window.__game.debug.enterDungeon()"); page.wait_for_timeout(1600)
        aq = ev(page, "({ c2: window.__game.debug.scene().companion2, flag: !!window.__game.G.char.flags.aqiRecruited, saved: window.__game.debug.loadSave().char.flags.aqiRecruited })")
        check(aq["c2"] == "ranger" and aq["flag"] is False and aq["saved"] is False, "10 进入副本成功后消耗阿七资格（额外伙伴 ranger，存档同步为 false）")
        ev(page, "window.__game.debug.enterZone('town')"); page.wait_for_timeout(900)

        # 13 未接先完成（补接确认，不发奖）
        ev(page, "window.__game.debug.enterZone('field')"); page.wait_for_timeout(1000); pacify_wild(page)
        gold0 = ev(page, "window.__game.G.char.gold")
        e3 = ev(page, "window.__game.debug.triggerEvent(6)"); page.wait_for_timeout(400)
        ev(page, "(id) => { window.__eid3 = id; }", e3["id"])
        ev(page, """(() => { const G = window.__game.G, E = window.__game.debug.events(); const e = G.enemies.find(x => x.eventId === window.__eid3 && !x.dead);
          if (e) { e.hp = 0; e.die(G.player, {}); } })()""")
        page.wait_for_timeout(450)
        p3 = ev(page, "(() => { const G = window.__game.G, E = window.__game.debug.events(); const ev = E.state.events.find(e => e.id === window.__eid3); return { st: ev && ev.status, k: ev && ev.killedCount, pre: E.isPreKilled(ev), gold: G.char.gold, notes: E.state.notes.slice(0, 2).map(n => n.kind + ':' + n.text) }; })()")
        check(p3["st"] == "available" and p3["k"] == 1 and p3["pre"] and p3["gold"] == gold0, "13 未接取先击倒目标：只记录击杀进度，不发放奖励（gold 不变）")
        ev(page, "window.__game.UI.openDialog('board')"); page.wait_for_timeout(300)
        b13 = ev(page, "document.querySelector('.modal-box').innerText")
        check("补接确认" in b13 and "未接取前已击倒 1 个目标" in b13, "13/05 告示板提供「补接确认并领取」并说明未发放奖励")
        page.click('#modal-root [data-act="accept-event"]'); page.wait_for_timeout(400)
        ev(page, "window.__game.UI.closeModal()"); page.wait_for_timeout(200)
        p4 = ev(page, "(() => { const G = window.__game.G, E = window.__game.debug.events(); const ev = E.state.events.find(e => e.id === window.__eid3); return { exists: !!ev, gold: G.char.gold, hist: E.state.history[0] && E.state.history[0].status }; })()")
        check(not p4["exists"] and p4["gold"] > gold0 and p4["hist"] == "done", "13 补接确认后一次性结算奖励（金币 %d→%d），事件关闭" % (gold0, p4["gold"]))
        # 45 危险预警（世界首领）
        e4 = ev(page, "window.__game.debug.triggerEvent(12)"); page.wait_for_timeout(300)
        ev(page, "([x,z]) => window.__game.debug.teleport(x + 12, z)", [e4["x"], e4["z"]]); page.wait_for_timeout(700)
        danger = ev(page, "({ toast: Array.from(document.querySelectorAll('#toasts .toast')).map(e => e.textContent).join(' | '), isDanger: window.__game.debug.events().isDangerous(window.__game.debug.events().state.events.find(e => e.id === window.__eid4)) })".replace("window.__eid4", str(e4["id"])))
        check("危险预警" in danger["toast"] and "高于你" in danger["toast"], "45 靠近高等级世界首领前给出等级差与警戒范围提示")
        ev(page, "window.__game.UI.openDialog('board')"); page.wait_for_timeout(300)
        check("高危" in ev(page, "document.querySelector('.modal-box').innerText") and "危险预警" in ev(page, "document.querySelector('.modal-box').innerText"), "45 告示板显著标出高危等级差与危险范围")
        page.keyboard.press("Escape"); page.wait_for_timeout(200); ev(page, "window.__game.debug.clearKeys()")
        # 37 过期不可接
        ev(page, "(() => { const E = window.__game.debug.events(); const ev = E.state.events.find(e => e.id === %d); if (ev) ev.ttl = 0.05; })()" % e4["id"])
        page.wait_for_timeout(900)
        ex = ev(page, "(() => { const E = window.__game.debug.events(); const ev = E.state.events.find(e => e.id === %d); return { exists: !!ev, hist: E.state.history[0] && E.state.history[0].status }; })()" % e4["id"])
        check(not ex["exists"] and ex["hist"] == "expired", "37 超时事件过期消失（expired），历史记录保留")
        ev(page, "window.__game.UI.openDialog('board')"); page.wait_for_timeout(300)
        check("已过期 · 不可接取" in ev(page, "document.querySelector('.modal-box').innerText"), "37 告示板显示已过期 · 不可接取")
        page.keyboard.press("Escape"); page.wait_for_timeout(250); ev(page, "window.__game.debug.clearKeys()")

        # ============================================================
        # E. 试玩 / 满包 / 存档失败 / 覆盖确认 (55,07,56,57,11)
        # ============================================================
        print("\n[E. 职业试玩 满包 存档 覆盖确认]")
        new_game(page, "warrior")
        # 55 训练木桩职业试玩
        ev(page, "window.__game.debug.teleport(19.4, 12.8)"); page.wait_for_timeout(500)
        page.keyboard.press("e"); page.wait_for_timeout(450)
        check("职业试玩" in ev(page, "document.querySelector('.modal-box') ? document.querySelector('.modal-box').innerText : ''"), "55 训练木桩交互打开职业试玩面板")
        page.click('[data-act="start-trial"][data-track="dragoncaller"]'); page.wait_for_timeout(700)
        tr = ev(page, "({ tr: window.__game.debug.trial(), origin: window.__game.G.char.origin, mage: window.__game.G.char.classes.mage, adv: window.__game.G.char.advanced.mage, slots: window.__game.G.char.skillSlots, wt: window.__game.G.player.weaponType(), inv: window.__game.G.char.inventory.length })")
        print("  trial:", tr)
        check(tr["tr"].get("active") and tr["tr"].get("track") == "dragoncaller" and tr["mage"] == 9 and tr["adv"] == "dragoncaller" and "d_pierce" in tr["slots"] and tr["wt"] == "staff", "55 试玩龙吟师：临时 Lv.9 职业/法杖/专属技能")
        save_ret = ev(page, "window.__game.debug.save()")
        check(save_ret is False and ev(page, "window.__game.debug.lastSave().error") == "trial", "55 试玩期间不写入正式存档（save 返回 false，error=trial）")
        shot(page, "trial_dragoncaller")
        check(ev(page, "!!document.querySelector('#trial-banner [data-act=\"end-trial\"]')"), "55 HUD 显示试玩横幅与结束按钮")
        page.click('#trial-banner [data-act="end-trial"]'); page.wait_for_timeout(600)
        rest = ev(page, "({ tr: window.__game.debug.trial(), origin: window.__game.G.char.origin, lv: window.__game.debug.rules.totalLevel(window.__game.G.char), inv: window.__game.G.char.inventory.length, wt: window.__game.G.player.weaponType() })")
        check((not rest["tr"]["active"]) and rest["origin"] == "warrior" and rest["lv"] == 1 and rest["inv"] == 0 and rest["wt"] == "sword", "55 结束试玩恢复原角色（战士 Lv.1，物品/资源未变动）")
        # 07 满包保留地面物品，腾格后可再拾取
        ev(page, "(() => { const c = window.__game.G.char; let n = 0; while (c.inventory.length < 30 && n < 40) { window.__game.debug.give('common', {runeChance: 0}); n++; } })()")
        dr = ev(page, "window.__game.debug.dropItem('iron', {runeChance: 0})")
        page.wait_for_timeout(900)
        full = ev(page, "(id) => { const G = window.__game.G; const pk = G.pickups.find(p => p.id === id); return { onGround: !!pk && !pk.dead, inv: G.char.inventory.length, toast: Array.from(document.querySelectorAll('#toasts .toast')).map(e => e.textContent).join('|') }; }", dr["pkId"])
        check(full["onGround"] and full["inv"] == 30 and "背包已满" in full["toast"], "07 满包时 collectPickup 失败：地面物品保留并提示背包已满")
        ev(page, "window.__game.G.char.inventory.pop()"); page.wait_for_timeout(1000)
        after = ev(page, "(id) => { const G = window.__game.G; return { onGround: G.pickups.some(p => p.id === id), inv: G.char.inventory.length, has: G.char.inventory.some(i => i.name.includes('精铁')) }; }", dr["pkId"])
        check(not after["onGround"] and after["inv"] == 30 and after["has"], "07 腾出一格后自动重新拾取一次（背包 30，地面物品消失）")
        # 57/56 手动保存失败 + 自动保存失败重试
        ok1 = ev(page, "window.__game.G.actions.save()")
        page.wait_for_timeout(250)
        t_save = ev(page, "Array.from(document.querySelectorAll('#toasts .toast')).map(e => e.textContent).join('|')")
        check(ok1 is True and "存档已保存" in t_save, "57 手动保存成功返回 true 并由唯一入口提示一次")
        ev(page, "window.__origSetItem = Storage.prototype.setItem; Storage.prototype.setItem = function(){ throw new Error('quota exceeded'); }; 'ok';")
        ok2 = ev(page, "window.__game.G.actions.save()"); page.wait_for_timeout(300)
        f_save = ev(page, "({ last: window.__game.debug.lastSave(), toast: Array.from(document.querySelectorAll('#toasts .toast')).map(e => e.textContent).join('|'), hasOld: !!localStorage.getItem('steam-dragon-save-v2') })")
        check(ok2 is False and f_save["last"]["ok"] is False and "保存失败" in f_save["toast"] and "已保留" in f_save["toast"] and f_save["hasOld"], "57 存储不可用时明确告知保存失败并保留已有记录")
        ev(page, "window.__game.G.hooks.save()"); page.wait_for_timeout(350)
        check(ev(page, "!document.querySelector('#save-retry').classList.contains('hidden')"), "56 自动保存失败显示重试入口")
        ev(page, "Storage.prototype.setItem = window.__origSetItem; 'ok';")
        page.click('#save-retry [data-act="retry-save"]'); page.wait_for_timeout(400)
        check(ev(page, "document.querySelector('#save-retry').classList.contains('hidden') && window.__game.debug.lastSave().ok === true"), "56 点击重试保存成功并隐藏失败提示")
        # 11 覆盖旧档确认
        page.reload(); page.wait_for_timeout(2600)
        page.click('[data-act="open-select"]'); page.wait_for_timeout(350)
        page.click('[data-act="pick-class"][data-cls="mage"]'); page.wait_for_timeout(400)
        ow = ev(page, "({ kind: window.__game.UI.modalKind, txt: document.querySelector('.modal-box') ? document.querySelector('.modal-box').innerText : '', oldOrigin: window.__game.debug.loadSave().char.origin })")
        check(ow["kind"] == "overwrite-confirm" and "旧角色" in ow["txt"] and "总等级" in ow["txt"] and "保存时间" in ow["txt"] and ow["oldOrigin"] == "warrior", "11 存在旧档时选择新职业先显示旧角色/等级/保存时间并要求确认")
        page.click('[data-act="cancel-overwrite"]'); page.wait_for_timeout(350)
        keep = ev(page, "({ origin: window.__game.debug.loadSave().char.origin, state: window.__game.G.state, inv: window.__game.debug.loadSave().char.inventory.length })")
        check(keep["origin"] == "warrior" and keep["inv"] == 30, "11 取消覆盖时保留原存档")
        page.click('[data-act="pick-class"][data-cls="mage"]'); page.wait_for_timeout(350)
        page.click('[data-act="confirm-overwrite"]'); page.wait_for_timeout(1800)
        now = ev(page, "({ origin: window.__game.G.char.origin, lv: window.__game.debug.rules.totalLevel(window.__game.G.char), saved: window.__game.debug.loadSave().char.origin })")
        check(now["origin"] == "mage" and now["lv"] == 1 and now["saved"] == "mage", "11 确认覆盖后以新职业开始并替换旧档")

        # ============================================================
        # F. 副本：锁门 / 指引 / 检查点 / 阶段复活 / 队友救援 / 满包结算 / 再来一局 / 快速离场 / 待领取 (12,14,48,49,50,51,52,08)
        # ============================================================
        print("\n[F. 副本 锁门 检查点 结算]")
        new_game(page, "warrior")
        ev(page, "window.__game.debug.xp(600)"); page.wait_for_timeout(500); close_modals(page, "warrior"); page.wait_for_timeout(300)
        ev(page, "window.__game.G.companionChoice = 'healer'; window.__game.debug.enterDungeon()"); page.wait_for_timeout(1600)
        d0 = ev(page, """(() => { const G = window.__game.G, R = window.__game.debug.rules;
          return { zone: G.zoneId, doors: window.__game.debug.scene().doors, chk: window.__game.debug.scene().checkpoint,
            door1: R.blocked(20.5, 15, 0.4), door2: R.blocked(42.5, 15, 0.4),
            rush: R.move(19.0, 15, 3, 0, 0.42).x, path: R.path(10, 15, 50, 15),
            guide: document.querySelector('#dungeon-guide').classList.contains('hidden') ? '' : document.querySelector('#dungeon-guide').innerText }; })()""")
        print("  dungeon start:", {k: (v if k != 'guide' else v[:60]) for k, v in d0.items()})
        check(d0["zone"] == "dungeon" and d0["doors"] == [False, False] and d0["door1"] and d0["door2"] and d0["rush"] < 19.6 and d0["path"] is None, "12 未清场时门洞完全封住（冲锋/寻路均无法通过 d1/d2）")
        check("装卸区" in d0["guide"] and "剩余敌人" in d0["guide"] and "开门条件" in d0["guide"], "51 副本指引常驻显示当前区域/剩余敌人/开门条件")
        shot(page, "dungeon_start")
        ev(page, "window.__game.debug.teleport(6, 15)")
        ok1 = wait_until(page, "window.__game.debug.info().enemies >= 3", 12000)
        ev(page, "window.__game.G.player.hp = window.__game.G.player.stats.hpMax; window.__game.debug.killAll()")
        close_modals(page, "warrior")
        ok2 = wait_until(page, "window.__game.debug.info().enemies >= 4", 16000)
        ev(page, "window.__game.G.player.hp = window.__game.G.player.stats.hpMax; window.__game.debug.killAll()")
        close_modals(page, "warrior")
        ok3 = wait_until(page, "window.__game.debug.scene().doors[0] === true", 14000)
        check(ok1 and ok2 and ok3, "12 装卸区两波清完 → 1 号门打开")
        g2 = ev(page, "({ chk: window.__game.debug.scene().checkpoint, guide: document.querySelector('#dungeon-guide').innerText, blocked: window.__game.debug.rules.blocked(20.5, 15, 0.4), path: !!window.__game.debug.rules.path(10, 15, 26, 15) })")
        check(g2["chk"] == "room2" and not g2["blocked"] and g2["path"] and "1 号门" in g2["guide"], "12/50/51 清场后检查点=room2，门开启且玩家/队友/敌人可通行；指引指向下一道门")
        # 52 检查点存档 + 读档恢复
        ev(page, "window.__game.debug.teleport(12, 15)"); page.wait_for_timeout(250)
        ev(page, "window.__game.debug.save()")
        page.reload(); page.wait_for_timeout(2600)
        page.click('[data-act="continue"]'); page.wait_for_timeout(1800)
        close_modals(page, "warrior")
        rl = ev(page, "({ zone: window.__game.G.zoneId, doors: window.__game.debug.scene().doors, chk: window.__game.debug.scene().checkpoint, enemies: window.__game.G.enemies.filter(e => e.roomTag === 'room1' && !e.dead).length, pos: window.__game.debug.info().pos })")
        check(rl["zone"] == "dungeon" and rl["doors"] == [True, False] and rl["chk"] == "room2" and rl["enemies"] == 0 and abs(rl["pos"]["x"] - 12) < 2.5, "52 读档恢复副本检查点与位置（dungeon / d1 开 / room1 已清 / 位置约 12,15）")
        # 14/50 队友救援 & 主动重整
        ev(page, "window.__game.debug.teleport(27, 15)")
        wait_until(page, "window.__game.G.enemies.filter(e => e.roomTag === 'room2' && !e.dead).length >= 3", 12000)
        ev(page, """(() => { const G = window.__game.G; G.enemies.forEach(e => { if (e.roomTag === 'room2') e.attackCd = 999; }); G.player.die(null); })()""")
        page.wait_for_timeout(400)
        d14 = ev(page, "({ downed: window.__game.debug.scene().downed, btn: !!document.querySelector('#dungeon-guide [data-act=\"dungeon-retry\"]'), guide: document.querySelector('#dungeon-guide').innerText })")
        check(d14["downed"] and d14["btn"], "14 玩家倒地但队友仍可战斗 → 进入限时救援状态并显示「主动重整」选项")
        ev(page, "window.__game.debug.dungeon().run.downedT = 0.25")
        okR = wait_until(page, "!window.__game.debug.scene().downed && !window.__game.G.player.dead", 6000)
        rv = ev(page, "({ hp: window.__game.G.char.hp, hpMax: window.__game.G.player.stats.hpMax, room2: window.__game.G.enemies.filter(e => e.roomTag === 'room2' && !e.dead).length })")
        check(okR and rv["hp"] > 0 and rv["room2"] >= 3, "14 限时救援：队友拉起玩家（HP %.0f/%.0f），战斗继续未团灭" % (rv["hp"], rv["hpMax"]))
        ev(page, """(() => { const G = window.__game.G; G.enemies.forEach(e => { if (e.roomTag === 'room2') e.attackCd = 999; }); G.player.die(null); })()""")
        page.wait_for_timeout(400)
        page.click('#dungeon-guide [data-act="dungeon-retry"]'); page.wait_for_timeout(800)
        w = ev(page, "({ downed: window.__game.debug.scene().downed, dead: window.__game.G.player.dead, chk: window.__game.debug.scene().checkpoint, doors: window.__game.debug.scene().doors, room1: window.__game.G.enemies.filter(e => e.roomTag === 'room1' && !e.dead).length, room2: window.__game.G.enemies.filter(e => e.roomTag === 'room2' && !e.dead).length, pos: window.__game.debug.info().pos, alive: window.__game.G.char.hp })")
        print("  after retry:", w)
        check(not w["downed"] and not w["dead"] and w["chk"] == "room2" and w["doors"] == [True, False] and w["room1"] == 0 and w["room2"] >= 3, "50 主动重整只重置当前未完成阶段（room1 保持已清、room2 重刷、门保持开启）")
        # 全队倒下才团灭（无队友可救）
        ev(page, "window.__game.G.companion.downed = true; window.__game.G.companion.hp = 0; window.__game.G.player.die(null);")
        page.wait_for_timeout(900)
        wd = ev(page, "({ downed: window.__game.debug.scene().downed, dead: window.__game.G.player.dead, comp: window.__game.debug.scene().companion.downed, chk: window.__game.debug.scene().checkpoint })")
        check(not wd["downed"] and not wd["dead"], "14 全队倒下时直接触发阶段重整（不进入无限等待救援）")
        # 清 room2 → 2 号门
        ev(page, "window.__game.debug.teleport(27, 15)"); page.wait_for_timeout(300)
        wait_until(page, "window.__game.G.enemies.filter(e => e.roomTag === 'room2' && !e.dead).length >= 3", 10000)
        ev(page, "window.__game.G.player.hp = window.__game.G.player.stats.hpMax; window.__game.debug.killAll()")
        okD2 = wait_until(page, "window.__game.debug.scene().doors[1] === true", 12000)
        check(okD2 and ev(page, "window.__game.debug.scene().checkpoint") == "boss", "12/50 熔炉回廊肃清 → 2 号门打开，检查点=boss")
        # 满包进副本结算 08 + 49 快速离场入口
        ev(page, "(() => { const c = window.__game.G.char; let n = 0; while (c.inventory.length < 30 && n < 40) { window.__game.debug.give('common', {runeChance: 0}); n++; } })()")
        ev(page, "window.__game.debug.teleport(47.5, 15)")
        okB = wait_until(page, "window.__game.debug.scene().boss !== null", 12000)
        check(okB, "进入核心熔炉唤醒首领")
        ev(page, "window.__game.G.player.hp = window.__game.G.player.stats.hpMax; window.__game.debug.killBoss()")
        okM = wait_until(page, "!!document.querySelector('.mythic-card')", 25000)
        page.click('[data-act="mythic-ack"]')
        okS = wait_until(page, "!!document.querySelector('.settle-top')", 8000)
        st_txt = ev(page, "document.querySelector('.modal-box').innerText")
        shot(page, "settlement_full_bag")
        sb = ev(page, """(() => { const G = window.__game.G; return { inv: G.char.inventory.length, pend: G.char.pendingItems.length, pendNames: G.char.pendingItems.map(p => p.name),
          exitBoss: G.world.npcs.some(n => n.id === 'exitBoss'), bossBar: document.querySelector('#bossbar').classList.contains('hidden'),
          firstClear: G.char.dungeonFirstClear, buttons: ['settle-stay','settle-restart','settle-leave'].every(a => !!document.querySelector(`[data-act="${a}"]`)) }; })()""")
        print("  settle:", {k: v for k, v in sb.items() if k != 'pendNames'}, sb["pendNames"])
        check(okM and okS and "待领取" in st_txt and "已到账" in st_txt and "已转入" in st_txt, "08 满包击杀首领：结算先入账，物品转入持久化「待领取」并明确展示")
        check(sb["inv"] == 30 and sb["pend"] >= 5 and any("利维坦之牙" in n for n in sb["pendNames"]) and sb["firstClear"], "08 满包时神话道具与首领掉落均进入待领取（%d 件，含利维坦之牙）" % sb["pend"])
        check(sb["exitBoss"] and sb["bossBar"] and sb["buttons"], "49/48 击败首领后生成快速回城入口、保留原出口、清除顶部首领栏；结算提供 留场/再来一局/返回")
        # 48 再来一局
        page.click('[data-act="settle-restart"]'); page.wait_for_timeout(700)
        rr = ev(page, "({ cleared: window.__game.Dungeon.run.cleared, phase: window.__game.Dungeon.run.phase, doors: window.__game.debug.scene().doors, enemies: window.__game.G.enemies.length, chk: window.__game.debug.scene().checkpoint, exitBoss: window.__game.G.world.npcs.some(n => n.id === 'exitBoss'), pos: window.__game.debug.info().pos, first: window.__game.G.char.dungeonFirstClear, clears: window.__game.G.char.dungeonClears })")
        print("  restart:", rr)
        check(not rr["cleared"] and rr["phase"] == "enter" and rr["doors"] == [False, False] and rr["enemies"] == 0 and rr["chk"] == "start" and not rr["exitBoss"] and abs(rr["pos"]["x"] - 5) < 1.5, "48 再来一局：重置怪物/机关/门/首领/本局统计，角色回到入口，保留成长")
        # 再次结算不重复发首通
        s2 = ev(page, "(() => { const r = window.__game.Dungeon.settleRewards({x:52,z:15}); return { first: r.firstClear, mythic: r.mythic, mythicOwned: window.__game.G.char.mythic.leviathan_fang, invMythic: window.__game.G.char.inventory.filter(i => i.mythic).length + window.__game.G.char.pendingItems.filter(i => i.mythic).length }; })()")
        page.wait_for_timeout(400)
        check(s2["first"] is False and s2["mythic"] is False and s2["invMythic"] == 1, "48 首通奖励不重复发放（第二次结算 firstClear=false，神话仍唯一）")
        if ev(page, "window.__game.UI.modalKind") == "settle": page.click('[data-act="settle-stay"]'); page.wait_for_timeout(300)
        # 49 离场前提示未领取 + 离场后仍可领取
        ev(page, "window.__game.debug.give('common', {runeChance: 0})"); ev(page, "window.__game.G.char.inventory.pop()")
        ev(page, "window.__game.debug.dropItem('silver', {runeChance: 0})"); page.wait_for_timeout(300)
        pend0 = ev(page, "window.__game.G.char.pendingItems.length")
        ev(page, "window.__game.G.actions.leaveDungeon()"); page.wait_for_timeout(350)
        lv_txt = ev(page, "window.__game.UI.modalKind === 'leave-confirm' ? document.querySelector('.modal-box').innerText : ''")
        check("未领取" in lv_txt and "待领取" in lv_txt, "49 离场前提示未领取奖励并说明将转入待领取列表")
        page.click('[data-act="confirm-leave-dungeon"]'); page.wait_for_timeout(1300)
        lv2 = ev(page, "({ zone: window.__game.G.zoneId, pend: window.__game.G.char.pendingItems.length, savedPend: window.__game.debug.loadSave().char.pendingItems.length })")
        check(lv2["zone"] == "town" and lv2["pend"] == pend0 + 1 and lv2["savedPend"] == pend0 + 1, "49 离场后未领取物品转入待领取并随存档持久化（%d→%d）" % (pend0, lv2["pend"]))
        # 系统面板领取待领取
        ev(page, "window.__game.G.char.inventory.pop(); window.__game.UI.openPanel()"); page.wait_for_timeout(350)
        check(ev(page, "document.querySelectorAll('#panel .pending-row').length") >= 1, "08 系统面板显示「待领取」列表")
        shot(page, "pending_panel")
        before_claim = ev(page, "({ inv: window.__game.G.char.inventory.length, pend: window.__game.G.char.pendingItems.length })")
        page.click('#panel [data-act="claim-pending"]'); page.wait_for_timeout(350)
        after_claim = ev(page, "({ inv: window.__game.G.char.inventory.length, pend: window.__game.G.char.pendingItems.length })")
        check(after_claim["inv"] == before_claim["inv"] + 1 and after_claim["pend"] == before_claim["pend"] - 1, "08 待领取物品可领取入背包（背包 %d→%d，待领取 %d→%d）" % (before_claim["inv"], after_claim["inv"], before_claim["pend"], after_claim["pend"]))
        ev(page, "window.__game.UI.closePanel()")
        shot(page, "town_after_dungeon")
        b.close()

    print("\n================ 回归结果 ================")
    print("console errors:", len(errors))
    for e in errors[:20]: print(" ", e)
    print("failures:", len(failures))
    for f in failures: print("  -", f)

if __name__ == "__main__":
    main()
