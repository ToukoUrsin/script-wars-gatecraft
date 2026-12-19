# End-to-end test of this app in headless Chromium (Python Playwright). Development only: the page itself
# loads no library and never loads this file.
# Run:  pip install playwright && playwright install chromium
#       python3 tests/e2e.py . /tmp/out            (serves this folder on localhost)
#       python3 tests/e2e.py . /tmp/out https://toukoursin.github.io/script-wars-gatecraft/   (tests the live site)
# Prints a JSON report; "errors" lists every console error/warning and page error seen.
import sys, json, subprocess, time, os
from playwright.sync_api import sync_playwright
root, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
url = sys.argv[3] if len(sys.argv) > 3 else None
srv = None
if not url:
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8705', '-d', root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1); url = 'http://127.0.0.1:8705/'
errs = []; res = {}
def log(*a): print(*a, flush=True)
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
    pg = ctx.new_page(); pg.set_default_timeout(8000)
    pg.on('console', lambda m: errs.append(m.type + ': ' + m.text) if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.goto(url); pg.wait_for_timeout(900)
    C = "GateCraft.circuit"
    led = lambda label: pg.evaluate("(() => { const c = GateCraft.circuit; const g = [...c.gates.values()].find(g => g.label === %s); return c.inputValue(g.id, 0); })()" % json.dumps(label))
    sw = lambda label: pg.locator('.part.t-SWITCH', has=pg.locator('text.label', has_text=label)).first
    res['halfadder_A1B0'] = [led('Sum'), led('Carry')]
    pg.screenshot(path=out + '/g1-halfadder.png')
    sw('B').click(); pg.wait_for_timeout(700)
    res['halfadder_A1B1'] = [led('Sum'), led('Carry')]
    sw('A').click(); pg.wait_for_timeout(700)
    res['halfadder_A0B1'] = [led('Sum'), led('Carry')]
    # SR latch
    pg.click('[data-preset="srLatch"]'); pg.wait_for_timeout(800)
    res['sr_initial'] = [led('Q'), led('Q̅')]
    sw('S').click(); pg.wait_for_timeout(700); res['sr_set'] = [led('Q'), led('Q̅')]
    sw('S').click(); pg.wait_for_timeout(700); res['sr_hold_after_set'] = [led('Q'), led('Q̅')]
    pg.screenshot(path=out + '/g2-srlatch.png')
    sw('R').click(); pg.wait_for_timeout(700); res['sr_reset'] = [led('Q'), led('Q̅')]
    sw('R').click(); pg.wait_for_timeout(700); res['sr_hold_after_reset'] = [led('Q'), led('Q̅')]
    # run fast for a while: no stack overflow
    pg.fill('#speed', '30'); pg.dispatch_event('#speed', 'input'); pg.wait_for_timeout(1500)
    res['ticks_running'] = pg.evaluate(C + ".tick")
    # oscillator: pause + single step
    pg.click('[data-preset="oscillator"]'); pg.wait_for_timeout(300)
    pg.click('#playBtn'); res['paused'] = not pg.evaluate("GateCraft.running")
    seq = []
    for i in range(6):
        pg.click('#stepBtn'); seq.append([pg.evaluate(C + ".tick"), led('OSC')])
    res['osc_steps'] = seq
    for i in range(10): pg.click('#stepBtn')
    pg.screenshot(path=out + '/g3-osc.png')
    pg.click('#playBtn')
    # build: clear, add switch + NOT + LED via palette, wire them by clicks
    pg.click('#clearBtn'); pg.wait_for_timeout(200)
    res['cleared'] = pg.evaluate(C + ".gates.size")
    pg.click('.part-btn[data-type="SWITCH"]'); pg.click('.part-btn[data-type="NOT"]'); pg.click('.part-btn[data-type="LED"]')
    # drag an AND from the palette onto the board
    bb = pg.locator('#board').bounding_box()
    pb = pg.locator('.part-btn[data-type="AND"]').bounding_box()
    pg.mouse.move(pb['x'] + 20, pb['y'] + 20); pg.mouse.down(); pg.mouse.move(bb['x'] + 300, bb['y'] + 450, steps=8); pg.mouse.up()
    res['parts_after_add'] = pg.evaluate("[...GateCraft.circuit.gates.values()].map(g => g.type + '@' + g.x + ',' + g.y)")
    ids = pg.evaluate("[...GateCraft.circuit.gates.values()].map(g => g.id)")
    sid, nid, lid, aid = ids
    def pin(gid, kind, i=0):
        sel = '.part[data-id="%s"] .pin-hit.%s' % (gid, kind) + ('[data-pin="%d"]' % i if kind == 'in' else '')
        return pg.locator(sel)
    pin(sid, 'out').click(); pin(nid, 'in', 0).click()
    pin(nid, 'out').click(); pin(lid, 'in', 0).click()
    # drag-to-connect: switch out -> AND in 0
    a = pin(sid, 'out').bounding_box(); z = pin(aid, 'in', 0).bounding_box()
    pg.mouse.move(a['x'] + a['width'] / 2, a['y'] + a['height'] / 2); pg.mouse.down(); pg.mouse.move(z['x'] + z['width'] / 2, z['y'] + z['height'] / 2, steps=10); pg.mouse.up()
    pin(nid, 'out').click(); pin(aid, 'in', 1).click()
    res['wires'] = pg.evaluate(C + ".wires.size")
    pg.wait_for_timeout(600)
    res['led_not_of_switch_off'] = led('L1')
    # move the NOT gate by dragging its body; wire path must change
    before = pg.evaluate("document.querySelector('.wire .wire-line').getAttribute('d')")
    nb = pg.locator('.part[data-id="%s"] .body' % nid).first.bounding_box()
    pg.mouse.move(nb['x'] + 15, nb['y'] + nb['height'] / 2); pg.mouse.down(); pg.mouse.move(nb['x'] + 15, nb['y'] + 160, steps=8); pg.mouse.up()
    after = pg.evaluate("document.querySelector('.wire .wire-line').getAttribute('d')")
    res['wire_rerouted'] = before != after
    # overlap: try to drag the NOT onto the LED; it must not land on it
    lpos = pg.evaluate("(() => { const g = GateCraft.circuit.gates.get(%s); return [g.x, g.y] })()" % json.dumps(lid))
    nb2 = pg.locator('.part[data-id="%s"] .body' % nid).first.bounding_box(); lb = pg.locator('.part[data-id="%s"] .lamp' % lid).first.bounding_box()
    pg.mouse.move(nb2['x'] + 10, nb2['y'] + nb2['height'] / 2); pg.mouse.down(); pg.mouse.move(lb['x'] + 5, lb['y'] + 5, steps=10); pg.mouse.up()
    res['no_stacking'] = pg.evaluate("(() => { const gs = [...GateCraft.circuit.gates.values()]; const T = {AND:[4,3],OR:[4,3],XOR:[4,3],NAND:[4,3],NOR:[4,3],NOT:[3,2],SWITCH:[3,2],CLOCK:[3,2],LED:[2,2]}; for (const a of gs) for (const b of gs) if (a !== b && a.x < b.x + T[b.type][0] && a.x + T[a.type][0] > b.x && a.y < b.y + T[b.type][1] && a.y + T[a.type][1] > b.y) return false; return true })()")
    # space after palette click toggles play, does not add a part
    n0 = pg.evaluate(C + ".gates.size"); r0 = pg.evaluate("GateCraft.running")
    pg.click('.part-btn[data-type="XOR"]'); pg.keyboard.press(' ')
    res['space_after_palette'] = [pg.evaluate(C + ".gates.size") - n0, pg.evaluate("GateCraft.running") != r0]
    pg.keyboard.press(' ')
    pg.keyboard.press('Control+z')
    pg.screenshot(path=out + '/g4-built.png')
    # delete a wire by clicking it
    w0 = pg.evaluate(C + ".wires.size")
    wire = pg.locator('.wire[data-wire] .wire-hit').first
    wb = wire.bounding_box()
    d = pg.evaluate("(() => { const p = document.querySelector('.wire .wire-hit'); const L = p.getTotalLength(); const pt = p.getPointAtLength(L/2); const m = p.getScreenCTM(); return [pt.x*m.a + m.e, pt.y*m.d + m.f]; })()")
    pg.mouse.click(d[0], d[1]); pg.wait_for_timeout(100)
    res['wire_deleted'] = [w0, pg.evaluate(C + ".wires.size")]
    # delete the NOT gate (it has 3 wires: in, out->LED, out->AND) -> undo first to restore the wire
    pg.keyboard.press('Control+z')
    res['undo_restored_wire'] = pg.evaluate(C + ".wires.size")
    wn = pg.evaluate("[...GateCraft.circuit.wires.values()].filter(w => w.from === %s || w.to === %s).length" % (json.dumps(nid), json.dumps(nid)))
    pg.locator('.part[data-id="%s"] .body' % nid).first.click()
    pg.keyboard.press('Delete')
    res['delete_gate'] = {'wires_on_gate': wn, 'gate_gone': not pg.evaluate("GateCraft.circuit.gates.has(%s)" % json.dumps(nid)), 'dangling': pg.evaluate("[...GateCraft.circuit.wires.values()].filter(w => !GateCraft.circuit.gates.has(w.from) || !GateCraft.circuit.gates.has(w.to)).length"), 'dom_wires': pg.evaluate("document.querySelectorAll('.wire').length"), 'model_wires': pg.evaluate(C + ".wires.size"), 'inputWire_entries': pg.evaluate(C + ".inputWire.size")}
    # export / import roundtrip + id clash
    pg.click('[data-preset="fullAdder"]'); pg.wait_for_timeout(500)
    with pg.expect_download() as dl:
        pg.click('#exportBtn')
    path = out + '/exported.json'; dl.value.save_as(path)
    exp = json.load(open(path))
    res['export'] = [exp['format'], len(exp['gates']), len(exp['wires']), exp['nextId']]
    pg.click('#clearBtn')
    pg.set_input_files('#importFile', path); pg.wait_for_timeout(500)
    res['import'] = [pg.evaluate(C + ".gates.size"), pg.evaluate(C + ".wires.size")]
    pg.click('.part-btn[data-type="OR"]')
    res['new_id_after_import'] = pg.evaluate("[...GateCraft.circuit.gates.keys()].pop()")
    res['ids_unique'] = pg.evaluate("(() => { const all = [...GateCraft.circuit.gates.keys(), ...GateCraft.circuit.wires.keys()]; return all.length === new Set(all).size })()")
    pg.wait_for_timeout(800)
    res['fulladder_A1B1C0'] = [led('Sum'), led('Cout')]
    # bad import
    bad = out + '/bad.json'; open(bad, 'w').write('{"gates": [{"id": "g1", "type": "FLUX", "x": 1, "y": 1}], "wires": []}')
    pg.set_input_files('#importFile', bad); pg.wait_for_timeout(300)
    res['bad_import_toast'] = pg.inner_text('#toast')
    res['still_loaded'] = pg.evaluate(C + ".gates.size")
    # autosave + reload
    pg.wait_for_timeout(500)
    pg.reload(); pg.wait_for_timeout(700)
    res['after_reload'] = [pg.evaluate(C + ".gates.size"), pg.evaluate(C + ".wires.size")]
    pg.screenshot(path=out + '/g5-fulladder.png')
    pg.click('#clearBtn'); pg.wait_for_timeout(500); pg.reload(); pg.wait_for_timeout(600)
    res['cleared_stays_after_reload'] = pg.evaluate(C + ".gates.size")
    pg.keyboard.press('Control+z')
    m = ctx.new_page(); m.set_viewport_size({'width': 390, 'height': 844})
    m.on('console', lambda x: errs.append('m ' + x.type + ': ' + x.text) if x.type in ('error', 'warning') else None)
    m.goto(url); m.wait_for_timeout(700)
    m.click('[data-preset="halfAdder"]'); m.wait_for_timeout(600)
    res['mobile_overflow'] = m.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
    m.screenshot(path=out + '/g6-mobile.png', full_page=True)
    b.close()
if srv: srv.terminate()
res['errors'] = errs
json.dump(res, open(out + '/result.json', 'w'), indent=1)
print(json.dumps(res, indent=1, ensure_ascii=False))
