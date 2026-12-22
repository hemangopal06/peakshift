"""Exercise the packaged app in Chromium. Optionally verify a deployed static URL."""

import argparse
import csv
import os
import subprocess
import tempfile
from datetime import UTC, datetime
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def check_interactions(browser, url):
    page = browser.new_page(
        viewport={"width": 1280, "height": 700}, reduced_motion="no-preference"
    )
    q = page.locator
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    # Record entrances even if the browser finishes an animation before an assertion.
    page.add_init_script("""
        document.addEventListener('animationstart', e => {
          if (e.animationName === 'trace') document.body.dataset.trace = 'yes'
          if (e.animationName === 'rise' && e.target.id === 'compare')
            document.body.dataset.comparison = 'yes'
        })
    """)
    page.goto(url)
    expect(q("body")).to_have_attribute("data-trace", "yes")
    assert q("body").get_attribute("data-comparison") is None
    chart = q("#chart")
    chart.hover()
    expect(q("#tooltip")).to_be_visible()
    expect(q(".strip .inspected")).to_have_count(5)
    chart.click()
    expect(q("#unpin")).to_be_visible()
    pinned = q("#comparedHour").inner_text()
    q("#risk").click()
    expect(q("#comparedHour")).to_have_text(pinned)
    q("#compare").scroll_into_view_if_needed()
    expect(q("body")).to_have_attribute("data-comparison", "yes")
    expect(q(".strip .inspected")).to_have_count(5)
    q("#unpin").click()
    expect(q(".strip .inspected")).to_have_count(0)
    q('.strip [data-hour="8"]').first.hover()
    expect(q("#comparedHour")).to_have_text("08:00")
    q("#load").click()
    chart.focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowRight")
    expect(q("#unpin")).to_contain_text("01:00")
    page.keyboard.press("Escape")
    expect(q("#tooltip")).to_be_hidden()
    page.emulate_media(reduced_motion="reduce")
    q("#risk").click()
    assert q(".sweep").evaluate("el => getComputedStyle(el).animationName") == "none"
    assert (
        q("#cursor").evaluate("el => getComputedStyle(el).transitionDuration") == "0s"
    )
    q('[data-page="model"]').click()
    q("#model .panel").last.scroll_into_view_if_needed()
    assert q("#model").evaluate("el => el.getAnimations({subtree:true}).length") == 0
    assert not errors, errors
    page.close()

    touch = browser.new_page(has_touch=True, viewport={"width": 375, "height": 760})
    touch.goto(url)
    touch.locator("#chart").tap()
    expect(touch.locator("#unpin")).to_be_visible()
    touch.locator("#next").tap()
    expect(touch.locator("#unpin")).to_be_hidden()
    touch.close()


def check_live(browser, url):
    # Freeze the clock and stub only the remote data branch so CI stays reproducible.
    page = browser.new_page(timezone_id="Asia/Tokyo", reduced_motion="reduce")
    page.clock.install(time=datetime(2026, 12, 22, 20, 40, tzinfo=UTC))
    q = page.locator
    payload = {"version": 1, "regions": {}}
    for grid, source in (("MISO", "2026-12-22"), ("ERCO", "2026-12-22T20:30:00Z")):
        payload["regions"][grid] = {
            "checkedAt": "2026-12-22T20:33:00Z",
            "source": source,
            "days": {
                "2026-12-23": {
                    "startUTC": "2026-12-23T06:00:00Z",
                    "forecast": [50000 + i * 1000 for i in range(24)],
                }
            },
        }
    page.route(
        "https://raw.githubusercontent.com/**",
        lambda r: r.fulfill(json=payload, headers={"Access-Control-Allow-Origin": "*"}),
    )
    page.goto(url + "#live")
    expect(q("#calendar")).to_be_enabled()
    expect(q("#liveDate")).to_contain_text("Dec 23, 2026")
    expect(q("#compare")).to_be_hidden()
    q("#profile").select_option("1")
    q("#liveRegion").select_option("ERCO")
    q("#chart").focus()
    page.keyboard.press("ArrowRight")
    expect(q("#tooltip")).to_contain_text("01:00 CT")
    expect(q("#source")).to_contain_text("ERCOT")
    for size in (375, 768, 1024, 1440):
        page.set_viewport_size({"width": size, "height": 850})
        assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth")
    with page.expect_download() as dl:
        q("#calendar").click()
    assert dl.value.path().read_text().count("BEGIN:VEVENT") == 1
    with page.expect_download() as dl:
        q("#export").click()
    rows = list(csv.DictReader(dl.value.path().read_text().splitlines()))
    assert len(rows) == 24 and sum(int(r["run"]) for r in rows) == 8
    assert rows[0]["start_utc"] == "2026-12-23T06:00:00.000Z"
    payload["regions"]["ERCO"]["checkedAt"] = "2026-12-22T20:50:00Z"
    page.clock.fast_forward(16 * 60 * 1000)
    expect(q("#freshness")).to_contain_text("2:50 PM")
    payload["regions"]["ERCO"]["checkedAt"] = "2026-12-21T20:33:00Z"
    q("#refresh").click()
    expect(q("#notice")).to_contain_text("out of date")
    expect(q("#planner")).to_be_hidden()
    expect(q("#calendar")).to_be_disabled()
    expect(q("#export")).to_be_disabled()
    q("#liveRegion").select_option("MISO")
    expect(q("#planner")).to_be_visible()
    q('[data-page="planner"]').click()
    expect(q("#chartZone")).to_have_text("UTC")
    expect(q("#calendar")).to_be_hidden()
    expect(q("#export")).to_be_enabled()
    page.close()


def run(url, channel, capture):
    with sync_playwright() as driver, tempfile.TemporaryDirectory() as tmp:
        browser = driver.chromium.launch(channel=channel, headless=True)
        page = browser.new_page(
            viewport={"width": 1440, "height": 1040}, accept_downloads=True
        )
        page.set_default_timeout(10000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: print(m.text) if m.type == "error" else None)
        page.goto(url)
        q = page.locator
        expect(q("#badge")).to_have_text("No peak overlap")
        expect(q("#summary")).to_contain_text("03:00–12:00")
        page.evaluate("document.fonts.ready")

        def snap(name):
            if capture:
                page.emulate_media(reduced_motion="reduce")
                page.screenshot(
                    path=f"docs/{name}.png", full_page=True, animations="disabled"
                )
                page.emulate_media(reduced_motion="no-preference")

        snap("planner")
        q("#chart").focus()
        page.keyboard.press("ArrowRight")
        expect(q("#tooltip")).to_contain_text("01:00 UTC")
        q("#risk").click()
        expect(q("#chartName")).to_contain_text("Peak risk")
        q("#load").click()
        q("#next").click()
        expect(q("#date")).to_have_value("2025-01-16")
        q("#prev").click()
        with page.expect_download() as dl:
            q("#export").click()
        path = Path(tmp) / "plan.csv"
        dl.value.save_as(path)
        with path.open() as f:
            rows = list(csv.DictReader(f))
        assert len(rows) == 24 and sum(int(row["run"]) for row in rows) == 16
        q("#region").select_option("CISO")
        q("#date").fill("2025-03-09")
        q("#date").press("Tab")
        expect(q("#notice")).to_contain_text("2025-03-11")
        q("#custom").click()
        q("#values").fill("1,2")
        q("#entry .primary").click()
        expect(q("#entryError")).to_contain_text("24")
        q("#example").click()
        q("#entry .primary").click()
        expect(q("#badge")).to_have_text("Forecast only")
        expect(q("#compare")).to_be_hidden()
        q("#custom").click()
        q("#release").select_option("23")
        expect(q("#duration")).to_have_text("1 h")
        q("#profile").select_option("1")
        expect(q("#blocks")).to_have_value("1")
        q("#reset").click()
        q('[data-page="backtest"]').click()
        expect(q("#results")).to_contain_text("1,451")
        expect(q("#results")).to_contain_text("429")
        expect(q("#results")).to_contain_text("540")
        expect(q("#results")).to_contain_text("435")
        with page.expect_download() as replay_file:
            q("#download").click()
        replay_file.value.save_as(path)
        with path.open() as f:
            policy_rows = list(csv.DictReader(f))
        assert len(policy_rows) == 1451
        assert sum(int(row["timed"]) for row in policy_rows) == 435
        snap("backtest")
        q("#scope").select_option("MISO")
        q("#profile").select_option("1")
        expect(q("#scope")).to_have_value("MISO")
        q("#reset").click()
        expect(q("#results")).to_contain_text("365")
        q("[data-date]").first.click()
        expect(q("#date")).to_have_value("2025-03-28")
        q('[data-page="model"]').click()
        expect(q("#model")).to_contain_text("34,824")
        for size in (375, 768, 1024, 1440):
            page.set_viewport_size({"width": size, "height": 900})
            for section in ("model", "backtest", "planner"):
                q('[data-page="' + section + '"]').click()
                expect(q("#" + section)).to_be_visible()
                if section == "backtest":
                    expect(q("#results")).to_contain_text("365")
                assert page.evaluate(
                    "document.documentElement.scrollWidth<=window.innerWidth"
                ), (section, size)
                if size == 375 and section == "planner":
                    snap("mobile")
        assert not errors, errors
        check_interactions(browser, url)
        check_live(browser, url)
        browser.close()
        print(
            "Verified planner, export, missing dates, input validation, inference, replay, loss drilldown, model report and four widths."
        )


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("--url")
    args.add_argument("--channel", default=None)
    args.add_argument("--capture", action="store_true")
    opts = args.parse_args()
    proc = None
    try:
        url = opts.url
        if not url:
            proc = subprocess.Popen(
                ["node", "server.mjs"],
                stdout=subprocess.PIPE,
                text=True,
                env={**os.environ, "PORT": "0", "HOST": "127.0.0.1"},
            )
            url = proc.stdout.readline().strip().split()[-1]
        run(url, opts.channel, opts.capture)
    finally:
        if proc:
            proc.terminate()
            proc.wait()
