"""Exercise the packaged app in Chromium. Optionally verify a deployed static URL."""

import argparse
import csv
import os
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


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
                page.screenshot(path=f"docs/{name}.png", full_page=True)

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
