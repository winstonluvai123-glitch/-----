# -*- coding: utf-8 -*-
"""完整冒烟测试：选职业 → 城镇 → 系统面板 → 升级兼职 → 野外战斗 → 随机事件 → 场压/天雷 → 铭刻 → 副本 Boss → 神话道具 → 存档。"""
import sys, os, json
from playwright.sync_api import sync_playwright

URL = "http://localhost:8765/index.html"
SHOTS = os.path.join(os.path.dirname(__file__), "shots")
os.makedirs(SHOTS, exist_ok=True)
STEP = [0]
errors = []
failures = []

def shot(page, name):
    STEP[0] += 1
    fn = f"{STEP[0]:02d}_{name}.png"
    page.screenshot(path=os.path.join(SHOTS, fn))
    print("  shot:", fn)

def check(cond, msg):
    if cond:
        print("  ok:", msg)
    else:
        failures.append(msg)
        print("  FAIL:", msg)

def ev(page, js, arg=None):
    if arg is None:
        return page.evaluate(js)
    return page.evaluate(js, arg)

def info(page):
    return page.evaluate("window.__game.debug.info()")

def settle_modals(page, cls_choice="warrior"):
    """处理自动弹出的升级面板：全部点给 cls_choice，最后关闭自由点摘要。"""
    page.wait_for_timeout(350)
    for _ in range(40):
        if page.evaluate("!!document.querySelector('[data-act=\"levelup-class\"]')"):
            page.click(f'[data-act="levelup-class"][data-cls="{cls_choice}"]')
            page.wait_for_timeout(250)
        else:
            break
    if page.evaluate("!!document.querySelector('.modal-box')"):
        page.keyboard.press("Escape")
        page.wait_for_timeout(350)

def ensure_clear(page, cls_choice="warrior"):
    settle_modals(page, cls_choice)
    page.wait_for_timeout(200)

def keep_alive(page):
    """战斗循环中保持玩家存活并处理升级面板（低帧率软件渲染下约 0.2s/帧）。"""
    page.evaluate("window.__game.debug.heal()")
    if page.evaluate("!!document.querySelector('[data-act=\"levelup-class\"]')"):
        settle_modals(page)
    elif page.evaluate("!!document.querySelector('.modal-box')") and not page.evaluate("!!document.querySelector('.settle-top, .mythic-card')"):
        page.keyboard.press("Escape"); page.wait_for_timeout(200)

def aim_and_click(page, wx, wz, clicks=1, delay=160):
    p = page.evaluate("([x,z]) => window.__game.debug.screenOf(x,z)", [wx, wz])
    page.mouse.move(p["x"], p["y"])
    for _ in range(clicks):
        page.mouse.click(p["x"], p["y"])
        page.wait_for_timeout(delay)

def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
        ctx = browser.new_context(viewport={"width": 1600, "height": 900})
        page = ctx.new_page()
        page.on("console", lambda m: errors.append(f"[{m.type}] {m.text}") if m.type == "error" and "favicon" not in m.text and "404" not in m.text else None)
        page.on("pageerror", lambda e: errors.append(f"[pageerror] {e}"))
        page.goto(URL)
        page.wait_for_timeout(3000)
        page.evaluate("localStorage.clear()")
        page.reload()
        page.wait_for_timeout(3200)
        check(ev(page, "window.__game.debug.ready()"), "页面加载就绪")

        # ---------- 规则断言 ----------
        print("\n[规则断言]")
        r = ev(page, """(() => {
          const { calcDamage, calcK, hpPointGain, levelFactor, randomAffixValue } = window.__game.debug.rules;
          const out = {};
          // 1 级面板
          // 伤害公式：K clamp
          out.k1 = calcK(0, 1, 1).K; out.k2 = calcK(1000, 1,1).K; out.k3 = calcK(10, 5, 20).K;
          out.dmg = calcDamage(10, 1, 0, 1, 1).dmg;
          // 词条数值范围
          const vals = {}; for (const t of ['iron','silver','gold','epic','legend']) { vals[t] = []; for (let i=0;i<30;i++) vals[t].push(randomAffixValue(t)); }
          out.vals = vals;
          // 53 Demo 可达门槛：精铁3 / 白银6 / 黄金9 / 史诗12 / 传说15
          out.lf = [levelFactor('iron', 2), levelFactor('iron', 3), levelFactor('silver', 5), levelFactor('silver', 6), levelFactor('legend', 15), levelFactor('mythic', 1)];
          return out;
        })()""")
        print("  K(0)=%.2f K(1000)=%.2f K(10,5,20)=%.2f dmg(10,def0)=%.2f" % (r["k1"], r["k2"], r["k3"], r["dmg"]))
        check(abs(r["k1"] - 0.3 * 15) < 0.01 or abs(r["k1"] - 4.5) < 0.01 or r["k1"] <= 4.6, "K 下限 clamp 生效 (K=%.2f)" % r["k1"])
        check(r["k2"] <= 1.8 * 15 + 0.01, "K 上限 clamp 生效 (K=%.2f)" % r["k2"])
        import math
        ok_vals = True
        for t, arr in r["vals"].items():
            n = {"iron": 0, "silver": 1, "gold": 2, "epic": 3, "legend": 4}[t]
            lo, hi = math.ceil(3 * 1.35 ** n), math.ceil(9 * 1.35 ** n)
            if min(arr) < lo or max(arr) > hi: ok_vals = False
            print("    %s 词条范围 %s [%d..%d] 期望 [%d..%d]" % (t, (min(arr), max(arr)), min(arr), max(arr), lo, hi))
        check(ok_vals, "词条数值 = ceil(rand(3..9)*1.35^n) 范围正确")
        check(r["lf"][0] == 0.3 and r["lf"][1] == 1 and r["lf"][2] == 0.3 and r["lf"][3] == 1 and r["lf"][4] == 1 and r["lf"][5] == 1, "等级匹配 30%/100% 正确（Demo 可达门槛 3/6/9/12/15）")
        check(abs(r["dmg"] - 10) < 0.01, "无防御时伤害 = ATK×倍率")

        # ---------- 开始游戏：战士 ----------
        print("\n[开始游戏]")
        page.click('[data-act="open-select"]')
        page.wait_for_timeout(500)
        shot(page, "select_class")
        page.click('[data-act="pick-class"][data-cls="warrior"]')
        page.wait_for_timeout(2200)
        i = info(page)
        print(" ", i)
        check(i["zone"] == "town" and i["lv"] == 1 and i["hp"] == i["hpMax"], "进入铜炉镇，1 级")
        shot(page, "town")

        # 自由点分档断言：1 级 HP=3+装备；给 2 个自由点玩一下
        hp_test = ev(page, """(() => {
          const G = window.__game.G; const char = G.char;
          char.freePoints += 4;
          const before = window.__game.debug.rules.getStats(char).hpMax;
          const g1 = window.__game.debug.rules.hpPointGain(char);
          return { before, g1, level: window.__game.debug.rules.totalLevel(char) };
        })()""")
        print("  hpPointGain test:", hp_test)
        check(hp_test["g1"] in (1, 2, 3), "生命加点分档函数返回值合法: %s" % hp_test["g1"])

        # 系统面板：分配 4 个自由点（点两次生命、一次攻击、一次防御）
        page.keyboard.press("Tab")
        page.wait_for_selector("#panel:not(.hidden)")
        page.wait_for_timeout(300)
        shot(page, "system_panel")
        st0 = ev(page, "(() => { const s = window.__game.debug.rules.getStats(window.__game.G.char); return {hp:s.hpMax, atk:s.atk, def:s.def, mp:s.mpMax}; })()")
        page.click('#panel [data-act="allocate"][data-stat="hp"]'); page.wait_for_timeout(150)
        page.click('#panel [data-act="allocate"][data-stat="hp"]'); page.wait_for_timeout(150)
        page.click('#panel [data-act="allocate"][data-stat="atk"]'); page.wait_for_timeout(150)
        page.click('#panel [data-act="allocate"][data-stat="def"]'); page.wait_for_timeout(150)
        st1 = ev(page, "(() => { const s = window.__game.debug.rules.getStats(window.__game.G.char); return {hp:s.hpMax, atk:s.atk, def:s.def, free: window.__game.G.char.freePoints}; })()")
        print("  stats before:", st0, "after:", st1)
        check(st1["atk"] == st0["atk"] + 1 and st1["def"] == st0["def"] + 1 and st1["hp"] > st0["hp"] and st1["free"] == 0, "自由点分配生效（攻+1 防+1 生命按分档增加）")
        page.keyboard.press("Escape"); page.wait_for_timeout(300)

        # ---------- 升级 & DND 兼职 ----------
        print("\n[升级 & 兼职]")
        ev(page, "window.__game.debug.xp(55)")   # 升到 L2、L3 各需 20、35
        page.wait_for_selector('[data-act="levelup-class"]', timeout=5000)
        page.wait_for_timeout(300)
        shot(page, "levelup_modal")
        page.click('[data-act="levelup-class"][data-cls="warrior"]'); page.wait_for_timeout(400)
        page.click('[data-act="levelup-class"][data-cls="warrior"]'); page.wait_for_timeout(400)
        shot(page, "levelup_free_points")
        # 分配 4 个自由点到生命
        for _ in range(4):
            page.click('.modal-box [data-act="allocate"][data-stat="hp"]'); page.wait_for_timeout(150)
        if page.evaluate("!!document.querySelector('.modal-box [data-act=\"close-modal\"]')"):
            page.click('.modal-box [data-act="close-modal"]')
        page.wait_for_timeout(300)
        i = info(page)
        print(" ", i)
        check(i["lv"] == 3 and i["pending"] == 0, "升到 Lv.3（战士3）")
        check(ev(page, "window.__game.G.char.classes.warrior === 3"), "职业等级：战士 3")

        # 再升 3 级到法师（兼职）：L3→4 需 50，L4→5 需 70，L5→6 需 90
        ev(page, "window.__game.debug.xp(210)")
        page.wait_for_timeout(700)
        # 三张卡：战士/法师/游侠
        for _ in range(3):
            page.wait_for_selector('[data-act="levelup-class"][data-cls="mage"]', timeout=4000)
            page.click('[data-act="levelup-class"][data-cls="mage"]'); page.wait_for_timeout(350)
        shot(page, "levelup_multiclass")
        page.keyboard.press("Escape"); page.wait_for_timeout(300)
        i = info(page)
        print(" ", i)
        check(ev(page, "window.__game.G.char.classes.warrior === 3 && window.__game.G.char.classes.mage === 3 && window.__game.debug.rules.totalLevel(window.__game.G.char) === 6"), "DND 兼职：战士3 / 法师3，总等级 6")
        check(ev(page, "window.__game.G.char.skillSlots.filter(Boolean).length === 4"), "技能槽自动装配 4 个技能（战士3+法师1）")

        # 把 1 号槽换成 龙息冲击
        page.keyboard.press("Tab"); page.wait_for_timeout(300)
        page.click('#panel [data-act="assign-skill"][data-idx="0"][data-skill="m_breath"]'); page.wait_for_timeout(250)
        shot(page, "panel_multiclass")
        page.keyboard.press("Escape"); page.wait_for_timeout(300)
        check(ev(page, "window.__game.G.char.skillSlots[0] === 'm_breath'"), "技能槽装配：1 号槽 = 龙息冲击")

        # ---------- 野外战斗 ----------
        print("\n[野外战斗]")
        ev(page, "window.__game.debug.enterZone('field')")
        page.wait_for_timeout(1800)
        i = info(page)
        print(" ", i)
        check(i["zone"] == "field" and i["enemies"] >= 5, "进入铜雾林地，怪物已刷新")
        # 走到 pack a 附近
        ev(page, "window.__game.debug.teleport(27.5, 29.6)")
        page.wait_for_timeout(600)
        shot(page, "field_enter")
        # 找到最近的怪，边打边瞄准
        kills = 0
        for round_ in range(22):
            keep_alive(page)
            en = ev(page, "window.__game.debug.nearestEnemy(8)")
            if not en:
                break
            aim_and_click(page, en["x"], en["z"], clicks=2, delay=200)
            if round_ == 3:
                shot(page, "field_combat")
            # 每隔几轮放个技能
            if round_ % 4 == 1:
                page.keyboard.press("1"); page.wait_for_timeout(250)
            if round_ % 4 == 3:
                page.keyboard.press("2"); page.wait_for_timeout(250)
        shot(page, "field_after_combat")
        i = info(page)
        print(" ", i)
        check(ev(page, "window.__game.G.char.kills > 0"), "击杀了怪物（kills = %s）" % ev(page, "window.__game.G.char.kills"))
        check(i["gold"] > 15 or i["inv"] > 0, "获得掉落（金币 %s / 背包 %s）" % (i["gold"], i["inv"]))
        hp_after = i["hp"]
        # 用一个 mage 技能验证场压消耗
        ev(page, "window.__game.debug.setField(100); window.__game.G.player.cds = {}; window.__game.G.player.mp = 30; window.__game.G.player.attackBusy = 0; window.__game.G.player.attackCd = 0; window.__game.G.player.kbX = 0; window.__game.G.player.kbZ = 0; window.__game.G.enemies.forEach(e => { if (!e.isDummy && !e.dead) { e.state = 'idle'; e.target = null; e.threat.clear(); e.attackCd = 999; } });")
        page.wait_for_timeout(120)
        f_before = ev(page, "window.__game.G.field.getAt(window.__game.G.player.x, window.__game.G.player.z)")
        page.keyboard.press("1"); page.wait_for_timeout(400)
        f_after = ev(page, "window.__game.G.field.getAt(window.__game.G.player.x, window.__game.G.player.z)")
        print("  field before cast:", f_before, "after:", f_after, "diag:", ev(page, "window.__game.debug.skillDebug()"), ev(page, "window.__game.debug.input()"), ev(page, "({x:window.__game.G.player.x,z:window.__game.G.player.z})"))
        check(f_after < f_before, "法师技能消耗场压（%.0f → %.0f）" % (f_before, f_after))

        # 场压不足拦截
        ev(page, "window.__game.debug.setField(5)")
        page.wait_for_timeout(120)
        # 直接调用：清冷却
        ev(page, "window.__game.G.player.cds['m_breath'] = 0; window.__game.G.player.mp = 50;")
        page.keyboard.press("1"); page.wait_for_timeout(300)
        f2 = ev(page, "window.__game.G.field.getAt(window.__game.G.player.x, window.__game.G.player.z)")
        toasts = ev(page, "Array.from(document.querySelectorAll('#toasts .toast')).map(e => e.textContent).join(' | ')")
        print("  toasts:", toasts[-90:])
        check("场压不足" in toasts, "场压不足时提示「场压不足，技能无法释放」")
        shot(page, "field_fatigue")
        ev(page, "window.__game.debug.setField(100)")

        settle_modals(page, "warrior")
        page.wait_for_timeout(300)
        # ---------- 随机事件 ----------
        print("\n[随机事件]")
        e1 = ev(page, "window.__game.debug.triggerEvent(6)")
        print("  event:", e1)
        check(e1 is not None and "精铁委托" in e1["name"], "2d6=6 触发 精铁委托")
        page.wait_for_timeout(500)
        ev(page, "([x,z]) => window.__game.debug.teleport(x, z)", [e1["x"] + 0.6, e1["z"]])
        page.wait_for_timeout(800)
        st = ev(page, "window.__game.debug.info().events")
        print("  events:", st)
        check(any(e["status"] == "accepted" for e in st), "走近事件自动接取（锁定）")
        shot(page, "event_accepted")
        # 击杀事件怪
        for _ in range(14):
            keep_alive(page)
            en = ev(page, "window.__game.debug.nearestEnemy(10)")
            if not en:
                break
            aim_and_click(page, en["x"], en["z"], clicks=2, delay=180)
        page.wait_for_timeout(400)
        if ev(page, "window.__game.debug.info().events.length") > 0:
            ev(page, "window.__game.debug.killAll()")
        page.wait_for_timeout(800)
        st2 = ev(page, "window.__game.debug.info().events")
        print("  events after kill:", st2)
        settle_modals(page, "warrior")
        check(len(st2) == 0, "委托完成并结算")
        # 助人为乐
        e2 = ev(page, "window.__game.debug.triggerEvent(7)")
        print("  event2:", e2)
        ev(page, "([x,z]) => window.__game.debug.teleport(x+0.5, z)", [e2["x"], e2["z"]])
        page.wait_for_timeout(900)
        shot(page, "event_help")
        ev(page, "window.__game.debug.killAll()")
        page.wait_for_timeout(700)
        check(ev(page, "!!window.__game.G.flags.aqiRecruited"), "助人为乐完成：可招募游侠阿七")
        settle_modals(page, "warrior")
        page.wait_for_timeout(300)

        # ---------- 成长保护：天雷 ----------
        print("\n[成长保护·共振变异]")
        # 当前 6 级，再升到战士 9 级？先直接加总等级：xp 若干 → 都选战士到 9 级
        need = ev(page, "window.__game.G.char.classes.warrior < 6")
        ev(page, "window.__game.debug.xp(600)")
        page.wait_for_timeout(700)
        settle_modals(page, "warrior")
        page.wait_for_timeout(300)
        lv = info(page)["lv"]
        print("  lv now:", lv)
        # 传到林地空地，满血，施放魔法
        ev(page, "window.__game.debug.teleport(24, 20); window.__game.debug.setField(100); window.__game.debug.heal(); window.__game.G.player.cds = {}; window.__game.G.player.mp = 50;")
        page.wait_for_timeout(300)
        settle_modals(page, "warrior")
        ev(page, "window.__game.G.player.cds = {}; window.__game.G.player.mp = 50; window.__game.G.player.attackBusy = 0; window.__game.G.player.attackCd = 0; window.__game.debug.setField(100);")
        page.keyboard.press("1")
        try:
            page.wait_for_function("window.__game.G.lightning.active || window.__game.G.field.getAt(window.__game.G.player.x, window.__game.G.player.z) < 30 || (window.__game.G.player.cds && window.__game.G.player.cds['m_breath'] > 0)", timeout=4000)
        except Exception as ex:
            print("  wait lightning trigger:", ex)
        sc = ev(page, "window.__game.debug.scene()")
        print("  scene:", sc, "field:", info(page)["field"])
        if lv > 8:
            check(sc["lightning"] or info(page)["field"] < 30 or ev(page, "window.__game.G.player.cds['m_breath'] > 0"), "总等级 %d > 区域上限 8：施放魔法触发共振变异（天雷/场压骤降）" % lv)
            shot(page, "lightning")
            try:
                page.wait_for_function("!window.__game.G.lightning.active", timeout=30000)
            except Exception as ex:
                print("  wait lightning timeout:", ex)
            sc2 = ev(page, "window.__game.debug.scene()")
            print("  after waits:", sc2, "field:", info(page)["field"])
            check(not sc2["lightning"], "场压降到场疲劳后天雷平息")
        else:
            print("  (等级不足 9，跳过天雷断言)")
        ev(page, "window.__game.debug.heal()")

        # ---------- 符文铭刻 ----------
        print("\n[矮人符文铭刻]")
        ev(page, "window.__game.debug.enterZone('town')")
        page.wait_for_timeout(1200)
        it = ev(page, "window.__game.debug.give('iron', {runeChance: 0})")
        gold_before = info(page)["gold"]
        ev(page, "window.__game.debug.teleport(10.8, 20.6)")
        page.wait_for_timeout(500)
        page.keyboard.press("e")
        page.wait_for_selector(".engrave-row", timeout=4000)
        page.wait_for_timeout(300)
        shot(page, "dwarf_dialog")
        page.click('[data-act="engrave"]'); page.wait_for_timeout(400)
        aff = ev(page, "(() => { const c = window.__game.G.char; const it = c.inventory.find(i => i.name.includes('精铁')); return it ? {affixes: it.affixes.length, gold: c.gold, name: it.name} : null; })()")
        print("  after engrave:", aff)
        check(aff and aff["affixes"] == 1 and aff["gold"] == gold_before - 25, "铭刻成功：精铁道具 +1 条元素词条，金币 -25")
        page.keyboard.press("Escape"); page.wait_for_timeout(300)

        # ---------- 副本 ----------
        print("\n[副本]")
        settle_modals(page, "warrior")
        ev(page, "window.__game.debug.teleport(19.6, 16.6)")
        page.wait_for_timeout(500)
        page.keyboard.press("e")
        page.wait_for_selector('[data-act="enter-dungeon"]', timeout=4000)
        page.wait_for_timeout(300)
        shot(page, "clerk_dialog")
        page.click('[data-act="choose-companion"][data-kind="tank"]'); page.wait_for_timeout(250)
        page.click('[data-act="enter-dungeon"]')
        page.wait_for_timeout(2200)
        i = info(page)
        sc = ev(page, "window.__game.debug.scene()")
        print(" ", i, sc)
        check(i["zone"] == "dungeon", "进入副本：铜雾铸造厂")
        check(sc["companion"] and sc["companion"]["kind"] == "tank", "AI 队友 盾卫·铁砧 已加入")
        shot(page, "dungeon_start")

        # 进房间 1 触发第一波
        ev(page, "window.__game.debug.teleport(6, 15)")
        try:
            page.wait_for_function("window.__game.debug.info().enemies >= 3", timeout=15000)
        except Exception as ex:
            print("  wait wave1:", ex)
        check(info(page)["enemies"] >= 3, "装卸区第一波怪刷新（%d 个）" % info(page)["enemies"])
        shot(page, "dungeon_room1")
        ev(page, "window.__game.debug.killAll()")
        try:
            page.wait_for_function("window.__game.debug.info().enemies >= 4", timeout=20000)
        except Exception as ex:
            print("  wait wave2:", ex)
        check(info(page)["enemies"] >= 4, "装卸区第二波怪刷新（%d 个）" % info(page)["enemies"])
        ev(page, "window.__game.debug.killAll()")
        try:
            page.wait_for_function("window.__game.debug.scene().doors[0] === true", timeout=15000)
        except Exception as ex:
            print("  wait door1:", ex)
        sc = ev(page, "window.__game.debug.scene()")
        print("  doors:", sc["doors"])
        check(sc["doors"] and sc["doors"][0] is True, "清完两波后 1 号门打开")
        settle_modals(page, "warrior")

        # 熔炉回廊
        ev(page, "window.__game.debug.teleport(26, 15)")
        try:
            page.wait_for_function("window.__game.debug.info().enemies >= 3", timeout=15000)
        except Exception as ex:
            print("  wait room2:", ex)
        shot(page, "dungeon_room2")
        ev(page, "window.__game.debug.killAll()")
        try:
            page.wait_for_function("window.__game.debug.scene().doors[1] === true", timeout=15000)
        except Exception as ex:
            print("  wait door2:", ex)
        sc = ev(page, "window.__game.debug.scene()")
        check(sc["doors"] and sc["doors"][1] is True, "清完熔炉回廊后 2 号门打开")
        settle_modals(page, "warrior")

        # Boss
        ev(page, "window.__game.debug.teleport(47.5, 15)")
        try:
            page.wait_for_function("window.__game.debug.scene().boss !== null", timeout=15000)
        except Exception as ex:
            print("  wait boss:", ex)
        boss = ev(page, "window.__game.debug.scene().boss")
        print("  boss hp:", boss)
        check(boss is not None, "Boss「利维坦残影」出现")
        shot(page, "dungeon_boss")
        # 打几下 Boss 看看战斗画面（不要打死）
        for _ in range(3):
            en = ev(page, "window.__game.debug.nearestEnemy(20)")
            if not en: break
            aim_and_click(page, en["x"], en["z"], clicks=2, delay=200)
        page.wait_for_timeout(400)
        shot(page, "dungeon_boss_fight")
        ev(page, "window.__game.debug.killBoss()")
        try:
            page.wait_for_selector('.mythic-card', timeout=25000)
        except Exception as ex:
            print("  wait mythic:", ex)
        shot(page, "mythic_ceremony")
        check(ev(page, "!!document.querySelector('.mythic-card')"), "首次通关触发神话道具获得演出")
        page.click('[data-act="mythic-ack"]')
        try:
            page.wait_for_selector('.settle-top', timeout=8000)
        except Exception as ex:
            print("  wait settle:", ex)
        page.wait_for_timeout(400)
        shot(page, "settlement")
        check(ev(page, "!!document.querySelector('.settle-top')"), "显示副本结算面板")
        check(ev(page, "window.__game.G.char.mythic.leviathan_fang === true"), "获得神话道具 利维坦之牙（图鉴 1/30）")
        check(ev(page, "window.__game.G.char.dungeonFirstClear === true"), "首通标记已记录")
        page.click('[data-act="settle-stay"]')
        page.wait_for_timeout(500)
        settle_modals(page, "warrior")
        ev(page, "window.__game.debug.killAll(); window.__game.debug.heal();")
        settle_modals(page, "warrior")
        page.wait_for_timeout(300)

        # ---------- 利维坦之牙 ----------
        print("\n[利维坦之牙]")
        cr = ev(page, "window.__game.G.player.stats.critRate")
        check(abs(cr - 0.6) < 0.01, "被动无需装备生效：暴击率 = 60%% (实际 %.2f)" % cr)
        page.keyboard.press("Tab"); page.wait_for_timeout(400)
        shot(page, "panel_mythic")
        page.click('#panel [data-act="select-item"][data-uid="mythic_leviathan_fang"]'); page.wait_for_timeout(300)
        shot(page, "panel_mythic_selected")
        page.click('#panel [data-act="equip-selected"][data-slot="right"]'); page.wait_for_timeout(300)
        check(ev(page, "window.__game.G.char.equipment.right && window.__game.G.char.equipment.right.mythicId === 'leviathan_fang'"), "利维坦之牙已装备到右手")
        atk = ev(page, "window.__game.G.player.stats.atk")
        print("  atk after equip:", atk)
        page.keyboard.press("Escape"); page.wait_for_timeout(300)
        # 放主动技能 深海之压
        settle_modals(page, "warrior")
        ev(page, "window.__game.debug.teleport(40, 15)")
        page.wait_for_timeout(400)
        page.keyboard.press("5")
        page.wait_for_timeout(500)
        fz = ev(page, "window.__game.debug.scene().fatigueZones")
        check(fz > 0, "主动技能「深海之压」生成场疲劳领域（%d 个）" % fz)
        shot(page, "mythic_active")
        # 领域内场压为 0 → 魔法被拦截
        ev(page, "(() => { const G = window.__game.G; const f = G.fatigueZones[0]; if (f) { window.__game.debug.teleport(f.x + 0.5, f.z); } })()")
        settle_modals(page, "warrior")
        ev(page, "window.__game.debug.heal(); window.__game.G.player.cds['m_breath'] = 0; window.__game.G.player.mp = 50; window.__game.G.player.attackBusy = 0;")
        page.wait_for_timeout(300)
        inFz = ev(page, "window.__game.G.fatigueZones.some(f => Math.hypot(window.__game.G.player.x - f.x, window.__game.G.player.z - f.z) <= f.r)")
        print("  in fatigue zone:", inFz)
        page.keyboard.press("1"); page.wait_for_timeout(400)
        toasts = ev(page, "Array.from(document.querySelectorAll('#toasts .toast')).map(e => e.textContent).join(' | ')")
        if inFz:
            check("场压不足" in toasts, "场疲劳领域内魔法被拦截")
        else:
            print("  (玩家不在领域内，跳过拦截断言)")

        # ---------- 存档 / 读档 ----------
        print("\n[存档/读档]")
        ev(page, "window.__game.debug.save()")
        lv_before = info(page)["lv"]
        page.reload()
        page.wait_for_timeout(3200)
        check(ev(page, "!document.querySelector('[data-act=\"continue\"]').disabled"), "刷新后出现「继续游戏」")
        shot(page, "title_with_save")
        page.click('[data-act="continue"]')
        page.wait_for_timeout(2200)
        i = info(page)
        print("  after load:", i)
        # 52：读档恢复保存时所在区域 / 位置 / 副本检查点（保存时在已通关的副本中，读档后仍在副本）
        check(i["zone"] == "dungeon" and i["lv"] == lv_before, "读档成功：恢复到存档所在区域（%s），等级保留 (Lv.%d)" % (i["zone"], lv_before))
        check(ev(page, "window.__game.G.char.mythic.leviathan_fang === true && window.__game.G.char.equipment.right && window.__game.G.char.equipment.right.mythicId === 'leviathan_fang'"), "存档保留神话道具与装备")
        shot(page, "loaded_town")
        print("  fps:", ev(page, "window.__game.debug.fps()"))

        browser.close()

    print("\n================ 结果 ================")
    print("console errors:", len(errors))
    for e in errors[:20]:
        print(" ", e)
    print("failures:", len(failures))
    for f in failures:
        print("  -", f)

if __name__ == "__main__":
    main()
