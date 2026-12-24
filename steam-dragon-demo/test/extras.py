# -*- coding: utf-8 -*-
"""补充测试：法师/游侠开局、转职与遗忘、元素词条、医师队友、Boss 三阶段与召唤。"""
import os, math
from playwright.sync_api import sync_playwright

URL = "http://localhost:8765/index.html"
SHOTS = os.path.join(os.path.dirname(__file__), "shots")
errors, failures = [], []

def check(cond, msg):
    if cond: print("  ok:", msg)
    else: failures.append(msg); print("  FAIL:", msg)

def ev(page, js, arg=None):
    return page.evaluate(js, arg) if arg is not None else page.evaluate(js)

def shot(page, name):
    page.screenshot(path=os.path.join(SHOTS, "x_" + name + ".png")); print("  shot:", name)

def new_game(page, cls):
    page.evaluate("localStorage.clear()")
    page.reload(); page.wait_for_timeout(2600)
    page.click('[data-act="open-select"]'); page.wait_for_timeout(350)
    page.click(f'[data-act="pick-class"][data-cls="{cls}"]'); page.wait_for_timeout(1800)

def settle_modals(page, cls):
    for _ in range(40):
        if page.evaluate("!!document.querySelector('[data-act=\"levelup-class\"]')"):
            page.click(f'[data-act="levelup-class"][data-cls="{cls}"]'); page.wait_for_timeout(140)
        else: break
    if page.evaluate("!!document.querySelector('.modal-box')"):
        page.keyboard.press("Escape"); page.wait_for_timeout(250)

def main():
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel="msedge", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
        page = b.new_page(viewport={"width": 1280, "height": 720})
        page.on("console", lambda m: errors.append(f"[{m.type}] {m.text}") if m.type == "error" and "favicon" not in m.text and "404" not in m.text else None)
        page.on("pageerror", lambda e: errors.append(f"[pageerror] {e}"))
        page.goto(URL); page.wait_for_timeout(2600)

        # ============ A. 法师开局 + 普攻 + 技能 + 转职/遗忘 ============
        print("\n[A. 法师开局 / 转职 / 遗忘]")
        new_game(page, "mage")
        st = ev(page, "(() => { const G = window.__game.G; return { lv: G.char.classes.mage, slots: G.char.skillSlots, wt: G.player.weaponType(), mp: G.player.mp, mpMax: G.player.stats.mpMax }; })()")
        print("  mage start:", st)
        check(st["lv"] == 1 and st["wt"] == "staff" and st["slots"][0] == "m_breath", "法师开局：法杖 + 龙息冲击")
        ev(page, "window.__game.debug.enterZone('field')"); page.wait_for_timeout(1200)
        ev(page, "window.__game.debug.teleport(27.5, 29.8)"); page.wait_for_timeout(400)
        # 普攻（场能飞弹）：对慢速木桩式目标（蒸汽傀儡）连续射击
        ev(page, "window.__game.debug.teleport(24, 24)"); page.wait_for_timeout(300)
        eid = ev(page, "window.__game.debug.spawn('golem', 8, 2.5, 0)")
        page.wait_for_timeout(500)
        f0 = ev(page, "window.__game.G.field.getAt(window.__game.G.player.x, window.__game.G.player.z)")
        hp0 = ev(page, "(id) => { const e = window.__game.G.enemies.find(x => x.id === id); return e ? e.hp : -1; }", eid)
        for _ in range(24):
            ep = ev(page, "(id) => { const e = window.__game.G.enemies.find(x => x.id === id); return e ? {x: e.x, z: e.z, hp: e.hp} : null; }", eid)
            if not ep: break
            sp = ev(page, "([x,z]) => window.__game.debug.screenOf(x, z)", [ep["x"], ep["z"]])
            page.mouse.move(sp["x"], sp["y"])
            page.mouse.click(sp["x"], sp["y"])
            page.wait_for_timeout(150)
            if ep["hp"] < hp0: break
        page.wait_for_timeout(400)
        hp1 = ev(page, "(id) => { const e = window.__game.G.enemies.find(x => x.id === id); return e ? e.hp : -1; }", eid)
        f1 = ev(page, "window.__game.G.field.getAt(window.__game.G.player.x, window.__game.G.player.z)")
        print("  golem hp", hp0, "→", hp1, "field", round(f0, 1), "→", round(f1, 1))
        check(hp1 < hp0, "法师普攻（场能飞弹）命中敌人")
        ev(page, "(id) => { const e = window.__game.G.enemies.find(x => x.id === id); if (e) { e.hp = 0; e.die(window.__game.G.player, {}); } }", eid)
        shot(page, "mage_field")
        settle_modals(page, "mage")

        # 升级到 法师4，测试遗忘（转职前可遗忘）
        ev(page, "window.__game.debug.xp(175)"); page.wait_for_timeout(500)  # L1→2:20, 2→3:35, 3→4:50, 4→5:70
        settle_modals(page, "mage"); page.wait_for_timeout(300)
        lv = ev(page, "window.__game.G.char.classes.mage")
        print("  mage lv:", lv)
        check(lv == 5, "法师升到 5 级（并处理完升级面板）")
        ev(page, "window.__game.G.actions.forgetClass('mage')"); page.wait_for_timeout(400)
        after_forget = ev(page, "(() => { const c = window.__game.G.char; return { lv: c.classes.mage, pending: c.pendingLevels }; })()")
        print("  after forget:", after_forget)
        check(after_forget["lv"] == 0 and after_forget["pending"] == 5, "转职前可遗忘：法师等级重置为 0 并返还 5 个等级点")
        settle_modals(page, "mage"); page.wait_for_timeout(300)
        check(ev(page, "window.__game.G.char.classes.mage") == 5, "重新分配等级点到 法师5")
        # 回城找导师转职 龙吟师
        ev(page, "window.__game.debug.enterZone('town')"); page.wait_for_timeout(1400)
        ev(page, "window.__game.debug.teleport(10.6, 13.4)"); page.wait_for_timeout(600)
        page.keyboard.press("e"); page.wait_for_timeout(400)
        check(ev(page, "!!document.querySelector('[data-act=\"advance\"][data-branch=\"dragoncaller\"]')"), "导师对话出现 龙吟师 转职按钮")
        shot(page, "mentor_advance")
        page.click('[data-act="advance"][data-cls="mage"][data-branch="dragoncaller"]'); page.wait_for_timeout(500)
        adv = ev(page, "(() => { const c = window.__game.G.char; return { adv: c.advanced.mage, skills: Object.keys(window.__game.debug.rules ? {} : {}), slots: c.skillSlots.slice(), spriteOk: !!window.__game.G.player.actor }; })()")
        print("  after advance:", adv)
        check(adv["adv"] == "dragoncaller", "转职成功：法师 → 龙吟师")
        check("d_roar" not in adv["slots"] and "d_pierce" in adv["slots"], "龙吟师专属技能（5 级解锁）已装配")
        # 转职后不可遗忘
        ev(page, "window.__game.G.actions.forgetClass('mage')"); page.wait_for_timeout(300)
        check(ev(page, "window.__game.G.char.classes.mage") == 5, "转职后遗忘被拒绝（等级仍为 5）")
        page.keyboard.press("Escape"); page.wait_for_timeout(300)
        shot(page, "dragoncaller_town")

        # ============ B. 游侠开局：闪避充能 + 陷阱 ============
        print("\n[B. 游侠开局 / 闪避 / 陷阱]")
        new_game(page, "ranger")
        ev(page, "window.__game.debug.enterZone('field')"); page.wait_for_timeout(1200)
        ev(page, "window.__game.debug.teleport(24, 24)"); page.wait_for_timeout(400)
        ch0 = ev(page, "window.__game.G.player.dodgeCharges")
        page.keyboard.press("Space"); page.wait_for_timeout(350)
        ch1 = ev(page, "window.__game.G.player.dodgeCharges")
        print("  dodge charges:", ch0, "→", ch1)
        check(ch0 == 2 and ch1 == 1, "游侠专属闪避：2 次充能，使用后剩 1")
        # 放捕兽夹
        en = ev(page, "window.__game.debug.nearestEnemy(30)")
        if en:
            ev(page, "([x,z]) => window.__game.debug.teleport(x-3, z)", [en["x"], en["z"]]); page.wait_for_timeout(400)
            en = ev(page, "window.__game.debug.nearestEnemy(10)")
        sp = ev(page, "([x,z]) => window.__game.debug.screenOf(x, z)", [en["x"], en["z"]])
        page.mouse.move(sp["x"], sp["y"])
        page.keyboard.press("1"); page.wait_for_timeout(500)
        traps = ev(page, "window.__game.G.traps.length")
        check(traps >= 1, "游侠放置捕兽夹（%d 个）" % traps)
        shot(page, "ranger_trap")
        # 等怪踩夹或被夹住（怪会主动靠近）
        try:
            page.wait_for_function("window.__game.G.traps.length < 1 || window.__game.G.enemies.some(e => e.status && e.status.root > 0)", timeout=12000)
        except Exception as ex: print("  wait trap trigger:", ex)
        roots = ev(page, "window.__game.G.enemies.filter(e => e.status && (e.status.root > 0 || (e.status.slow && e.status.slow.t > 0))).length")
        print("  rooted/slowed enemies:", roots, " traps left:", ev(page, "window.__game.G.traps.length"))
        check(ev(page, "window.__game.G.traps.length") < traps or roots > 0, "陷阱触发（束缚或减速）")
        settle_modals(page, "ranger")

        # ============ C. 元素词条（火）触发 + 医者队友 + Boss 三阶段 ============
        print("\n[C. 元素词条 / 医师队友 / Boss 阶段]")
        new_game(page, "warrior")
        ev(page, "window.__game.debug.xp(20)"); page.wait_for_timeout(500); settle_modals(page, "warrior"); page.wait_for_timeout(200)
        ev(page, "window.__game.debug.enterZone('field')"); page.wait_for_timeout(1200)
        ev(page, "window.__game.debug.teleport(24, 24)"); page.wait_for_timeout(300)
        # 强制给一件火词条精铁护甲并装备
        ok = ev(page, """(() => {
          const G = window.__game.G, c = G.char;
          const it = window.__game.debug.give('iron', {});
          it.affixes = [{ el: 'fire', type: 'dmg', v: 60 }]; it.rune = true;
          window.__game.UI.selectedItemUid = it.uid;
          G.actions.equipSelected(null);
          return { slot: Object.keys(c.equipment).find(k => c.equipment[k] === it), name: it.name };
        })()""")
        print("  equipped fire item:", ok)
        eid = ev(page, "window.__game.debug.spawn('golem', 8, 2.2, 0)")
        page.wait_for_timeout(500)
        ep = ev(page, "(id) => { const e = window.__game.G.enemies.find(x => x.id === id); return {x: e.x, z: e.z}; }", eid)
        sp = ev(page, "([x,z]) => window.__game.debug.screenOf(x, z)", [ep["x"], ep["z"]])
        page.mouse.move(sp["x"], sp["y"])
        for _ in range(8):
            page.mouse.click(sp["x"], sp["y"]); page.wait_for_timeout(200)
        page.wait_for_timeout(400)
        burn = ev(page, "(id) => { const e = window.__game.G.enemies.find(x => x.id === id); return e ? {burn: e.status.burn ? {dps: e.status.burn.dps, t: e.status.burn.t} : null, hp: e.hp} : null; }", eid)
        print("  target status:", burn)
        check(burn and burn["burn"] is not None, "火系词条触发灼烧（dps %.2f）" % ((burn or {}).get("burn") or {}).get("dps", 0))
        ev(page, "(id) => { const e = window.__game.G.enemies.find(x => x.id === id); if (e) e.hp = 0, e.die(window.__game.G.player, {}); }", eid)
        shot(page, "affix_burn")
        settle_modals(page, "warrior")

        # 医者队友 + 副本 Boss 阶段
        ev(page, "window.__game.G.companionChoice = 'healer'")
        ev(page, "window.__game.debug.enterDungeon()"); page.wait_for_timeout(1400)
        comp = ev(page, "window.__game.debug.scene().companion")
        print("  companion:", comp)
        check(comp and comp["kind"] == "healer", "AI 队友 医师·白鸦 已加入")
        # 医师治疗测试：把玩家血量降到 30%，并让治疗技能就绪
        ev(page, "(() => { const G = window.__game.G; G.char.hp = Math.max(2, G.player.stats.hpMax * 0.3); if (G.companion) G.companion.healCd = 0; })()")
        h0 = ev(page, "window.__game.G.char.hp")
        try:
            page.wait_for_function("window.__game.G.char.hp > " + str(h0 + 0.01), timeout=15000)
        except Exception as ex: print("  wait healer:", ex)
        h1 = ev(page, "window.__game.G.char.hp")
        print("  hp before/after healer:", h0, "→", h1)
        check(h1 > h0, "医师队友治疗玩家（%.1f → %.1f）" % (h0, h1))

        # 快速推进到 Boss
        try: page.wait_for_function("window.__game.debug.info().enemies >= 3", timeout=15000)
        except Exception as ex: print("  wait wave1:", ex)
        ev(page, "window.__game.debug.killAll()")
        page.wait_for_timeout(300); settle_modals(page, "warrior")
        try: page.wait_for_function("window.__game.debug.info().enemies >= 4", timeout=20000)
        except Exception as ex: print("  wait wave2:", ex)
        ev(page, "window.__game.debug.killAll()")
        page.wait_for_timeout(300); settle_modals(page, "warrior")
        try: page.wait_for_function("window.__game.debug.scene().doors[0] === true", timeout=15000)
        except Exception as ex: print("  wait door1:", ex)
        ev(page, "window.__game.debug.teleport(26, 15)")
        try: page.wait_for_function("window.__game.debug.info().enemies >= 3", timeout=15000)
        except Exception as ex: print("  wait room2:", ex)
        ev(page, "window.__game.debug.killAll()")
        page.wait_for_timeout(300); settle_modals(page, "warrior")
        try: page.wait_for_function("window.__game.debug.scene().doors[1] === true", timeout=15000)
        except Exception as ex: print("  wait door2:", ex)
        ev(page, "window.__game.debug.teleport(47.5, 15)")
        try: page.wait_for_function("window.__game.debug.scene().boss !== null", timeout=15000)
        except Exception as ex: print("  wait boss:", ex)
        settle_modals(page, "warrior")
        ev(page, "window.__game.debug.heal(); window.__game.debug.teleport(50, 15)")
        # 压到 55% 触发 P2
        ev(page, "(() => { const e = window.__game.G.enemies.find(x => x.isBoss && !x.dead); e.hp = e.hpMax * 0.56; window.__game.debug.heal(); })()")
        try: page.wait_for_function("(() => { const e = window.__game.G.enemies.find(x => x.isBoss && !x.dead); return !e || e.ai.phase >= 2; })()", timeout=15000)
        except Exception as ex: print("  wait phase2:", ex)
        p2 = ev(page, "(() => { const G = window.__game.G; const e = G.enemies.find(x => x.isBoss && !x.dead); return { phase: e ? e.ai.phase : null, adds: G.enemies.filter(x => x.minion && !x.dead).length }; })()")
        print("  P2:", p2)
        check(p2["phase"] == 2, "Boss 进入第二阶段")
        shot(page, "boss_phase2")
        # 在 P2 运行一段时间，让 Boss 使用技能（保持玩家不死）
        for _ in range(10):
            page.wait_for_timeout(700)
            ev(page, "window.__game.debug.heal()")
        # 压到 25% 触发 P3
        ev(page, "(() => { const e = window.__game.G.enemies.find(x => x.isBoss && !x.dead); if (e) e.hp = e.hpMax * 0.25; window.__game.debug.heal(); })()")
        try: page.wait_for_function("(() => { const e = window.__game.G.enemies.find(x => x.isBoss && !x.dead); return !e || e.ai.phase >= 3; })()", timeout=15000)
        except Exception as ex: print("  wait phase3:", ex)
        p3 = ev(page, "(() => { const G = window.__game.G; const e = G.enemies.find(x => x.isBoss && !x.dead); return { phase: e ? e.ai.phase : null, zones: G.fatigueZones.length, playerAlive: !G.player.dead }; })()")
        print("  P3:", p3)
        check(p3["phase"] == 3, "Boss 进入第三阶段（狂暴）")
        for _ in range(10):
            page.wait_for_timeout(700)
            ev(page, "window.__game.debug.heal()")
        shot(page, "boss_phase3")
        p3b = ev(page, "(() => { const G = window.__game.G; const e = G.enemies.find(x => x.isBoss && !x.dead); return { hp: e ? Math.round(e.hp) : null, playerHp: Math.round(G.char.hp), zones: G.fatigueZones.length, adds: G.enemies.filter(x => x.minion && !x.dead).length }; })()")
        print("  after P3 wait:", p3b)
        b.close()

    print("\n=== console errors:", len(errors))
    for e in errors[:20]: print(" ", e)
    print("=== failures:", len(failures))
    for f in failures: print("  -", f)

if __name__ == "__main__":
    main()
