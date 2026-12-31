"""Replay dashboard behavior against deterministic queue and weather fixtures."""

import argparse
import re
import asyncio
import mimetypes
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen

from playwright.async_api import async_playwright, expect

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
ORIGIN = 'https://pp-update-park-pulse.jacocksr.workers.dev'
CHART_URL = 'https://cdn.jsdelivr.net/npm/chart.js@4.5.1/dist/chart.umd.js'
NOW = datetime(2026, 12, 8, 16, tzinfo=timezone.utc)
STAMP = '2026-12-08T15:55:00Z'
PARKS = {'magic_kingdom': 'Magic Kingdom', 'epcot': 'EPCOT'}
RIDES = {
    '1': {'id': 1, 'name': 'Space Mountain', 'land': 'Tomorrowland'},
    '2': {'id': 2, 'name': 'Spaceship Earth', 'land': 'World Celebration'},
}
POINTS = [['2026-12-08T15:00:00Z', 20], ['2026-12-08T15:05:00Z', 25]]


def live_fixture():
    return {
        'updated_at': STAMP,
        'parks': {
            key: {
                'name': name, 'crowd_score': 4,
                'hours': {'day': '2026-12-08', 'open': '09:00', 'close': '18:00'},
                'rides': [dict(RIDES[ride], is_open=True, wait_time=wait, last_updated=STAMP)],
            }
            for (key, name), ride, wait in zip(PARKS.items(), RIDES, [20, 30])
        },
    }


def month_fixture(month):
    day = month + '-01'
    records = {
        ride: {'name': RIDES[ride]['name'], 'park': park, 'qualifies_for_park_average': True,
               'days': {day: {'avg_wait': avg, 'peak_wait': avg + 5, 'samples': 8}}}
        for park, ride, avg in zip(PARKS, RIDES, [20, 30])
    }
    if month == '2026-11':
        for record in records.values():
            first = record['days'][day]
            record['days']['2026-11-24'] = dict(first, avg_wait=first['avg_wait'] + 10)
    return {
        'schema_version': 1,
        'month': month,
        'available_history': {'earliest_month': '2026-11', 'latest_month': '2026-12'},
        'parks': {record['park']: {'days': record['days']} for record in records.values()},
        'rides': records,
        'special_events': {'magic_kingdom': {day: {'icon': '🎄', 'name': 'Special Ticketed Event'}}},
    }


async def verify_best_glint(page):
    foil = page.locator('#bestParkBanner .pp-best-foil')
    await expect(foil).to_have_attribute('aria-hidden', 'true')
    park_foil = page.locator('#ppCompactOverview .pp-best-park-sparkles')
    await expect(park_foil).to_have_count(1)
    await expect(park_foil).to_have_attribute('aria-hidden', 'true')
    await expect(park_foil.locator('.pp-best-star:visible')).to_have_count(0)
    assert await park_foil.evaluate("el => getComputedStyle(el).pointerEvents") == 'none'
    await park_foil.evaluate("el => { window.parkSparkleStarts = []; el.addEventListener('animationstart', event => parkSparkleStarts.push(event.animationName)); }")
    await expect(foil.locator('.pp-best-star:visible')).to_have_count(0)
    assert await foil.evaluate("el => getComputedStyle(el).pointerEvents") == 'none'
    await foil.evaluate("""foil => {
      window.bestGlintStarts = [];
      window.bestSparkleBursts = [];
      foil.addEventListener('animationstart', event => {
        bestGlintStarts.push(event.animationName);
        if (event.animationName === 'ppBestEdgeGlint') {
          const delay = event.target.style.getPropertyValue('--pp-best-star-delay');
          if (delay === '0ms') {
            bestSparkleBursts.push(Array.from(foil.querySelectorAll('.pp-best-star.is-lit'), star =>
              [star.style.left, star.style.top]));
          }
        }
      });
    }""")
    await page.emulate_media(reduced_motion='no-preference')
    await page.wait_for_function("bestGlintStarts.includes('ppBestMetalSweep')")
    await page.wait_for_function("bestSparkleBursts.length >= 2")
    await page.wait_for_function("parkSparkleStarts.includes('ppBestEdgeGlint')")
    assert await page.evaluate("parkSparkleStarts.every(name => name === 'ppBestEdgeGlint')")
    bursts = await page.evaluate("bestSparkleBursts")
    assert all(1 <= len(burst) <= 3 and len({tuple(edge) for edge in burst}) == len(burst)
               for burst in bursts), bursts
    assert await page.evaluate("bestGlintStarts.filter(name => name === 'ppBestMetalSweep').length") == 1
    toggle = page.locator('#bestParkBanner .pp-best-toggle')
    await toggle.click()
    await expect(toggle).to_have_attribute('aria-expanded', 'true')
    await page.wait_for_function("bestGlintStarts.filter(name => name === 'ppBestMetalSweep').length === 2")
    link = page.locator('#bestParkBanner .pp-best-link')
    await expect(link).to_be_visible()
    assert (await link.get_attribute('href')).endswith('/trends')
    # Warm, opaque surfaces must retain readable text over artwork in both themes.
    assert await link.evaluate('''el => {
      const s = getComputedStyle(el);
      const light = document.documentElement.dataset.theme === 'light';
      const luminance = rgb => rgb.match(/\\d+/g).slice(0, 3).map(Number)
        .map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
        .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      const [a,b] = [luminance(s.color), luminance(s.backgroundColor)].sort((a,b) => b-a);
      return s.color === (light ? 'rgb(112, 68, 0)' : 'rgb(255, 225, 160)') &&
        s.backgroundColor.startsWith('rgb(') && (a + .05) / (b + .05) >= 4.5;
    }''')
    await toggle.press('Tab')
    await expect(link).to_be_focused()
    assert await link.evaluate("el => getComputedStyle(el).outlineStyle === 'solid'")
    # Close during the opening sweep; the new sweep replaces it instead of stacking.
    await toggle.press('Enter')
    await expect(toggle).to_have_attribute('aria-expanded', 'false')
    await page.wait_for_function("bestGlintStarts.filter(name => name === 'ppBestMetalSweep').length === 3")
    # Disabling animation stops both effects and cancels the next turn.
    await page.evaluate("ParkPulseMotion.setEnabled(false)")
    await expect(foil.locator('.pp-best-star:visible')).to_have_count(0)
    assert await foil.evaluate("el => el.getAnimations({subtree: true}).length") == 0
    await expect(park_foil.locator('.pp-best-star:visible')).to_have_count(0)
    assert await park_foil.evaluate("el => el.getAnimations({subtree: true}).length") == 0
    await page.evaluate("ParkPulseMotion.setEnabled(true)")
    await page.emulate_media(reduced_motion='reduce')
    await toggle.click()
    await expect(toggle).to_have_attribute('aria-expanded', 'true')
    await toggle.click()
    await expect(toggle).to_have_attribute('aria-expanded', 'false')
    await expect(foil.locator('.pp-best-star:visible')).to_have_count(0)
    assert await foil.evaluate("el => el.getAnimations({subtree: true}).length") == 0
    assert await page.evaluate("bestGlintStarts.filter(name => name === 'ppBestMetalSweep').length") == 3
    await expect(park_foil.locator('.pp-best-star:visible')).to_have_count(0)

    # The same ranking that drives the gold banner transfers its outline to the
    # new winner. A stale report or absent comparable evidence clears it entirely.
    winner = page.locator('#ppCompactOverview .pp-best-park-outline')
    await page.evaluate("""() => {
      window.originalParkData = parkData;
      window.originalHistoricalSummary = historicalSummary;
      parkData = structuredClone(parkData);
      parkData.parks.epcot.rides[0].wait_time = 5;
      PPUI.snapshot.schedule();
    }""")
    await expect(winner).to_have_count(1)
    await expect(winner).to_have_attribute('data-park', 'epcot')
    await expect(page.locator('#bestParkBanner')).to_have_attribute('data-best-park', 'epcot')
    await expect(park_foil).to_have_count(1)
    await page.evaluate("parkData.updated_at = '2026-12-08T15:30:00Z'; PPUI.snapshot.schedule()")
    await expect(winner).to_have_count(0)
    await expect(park_foil).to_have_count(0)
    await page.evaluate("""() => {
      parkData = window.originalParkData;
      historicalSummary = { ...historicalSummary, rides: {} };
      PPUI.snapshot.schedule();
    }""")
    await expect(winner).to_have_count(0)
    await page.evaluate("historicalSummary = window.originalHistoricalSummary; PPUI.snapshot.schedule()")
    await expect(winner).to_have_count(1)
    await expect(winner).to_have_attribute('data-park', 'magic_kingdom')


async def verify_detail_gold(page):
    # The open card receives the exact same rim, not the outer dialog.
    details = page.locator('#ppParkExpand')
    mk = page.locator('#ppCompactOverview .pp1b-card[data-park=magic_kingdom]')
    epcot = page.locator('#ppCompactOverview .pp1b-card[data-park=epcot]')
    gold = details.locator('.park-card.pp-best-detail-outline')
    sparkle = details.locator('.pp-best-detail-sparkles')
    overview_sparkle = page.locator('#ppCompactOverview .pp-best-park-sparkles')
    await mk.click()
    await expect(details).to_be_visible()
    await expect(gold).to_have_count(1)
    await expect(gold).to_have_attribute('data-park-key', 'magic_kingdom')
    # The permanent dark veil brings the brighter pill surface into the
    # settled detailed view; retain the existing light-mode tint.
    light = await page.evaluate("document.documentElement.dataset.theme === 'light'")
    alpha = '0.22' if light else '0.14'
    veil = f'rgba(255, 255, 255, {alpha})'
    # A moved card may still have a background-color transition queued;
    # use retrying CSS assertions to check the final exact veil.
    await expect(gold.locator('.pulse-waits-pill-btn')).to_have_css('background-color', veil)
    await expect(gold.locator('.pulse-closure-main')).to_have_css('background-image', re.compile(re.escape(veil)))
    await expect(gold.locator('.pulse-waits')).to_have_css(
        'background-color' if light else 'background-image',
        veil if light else re.compile(re.escape(veil)))
    # CSS may still be blending the new border color in the first frame
    # after the winning class is attached. Assert the exact settled styles.
    tile_border = await mk.evaluate("""el => {
      const style = getComputedStyle(el);
      return [style.borderTopColor, style.borderTopWidth];
    }""")
    await expect(gold).to_have_css('border-top-color', tile_border[0])
    await expect(gold).to_have_css('border-top-width', tile_border[1])
    # A refresh can replace the detailed card between locator resolution
    # and evaluation. Resolve both live elements together while retrying.
    await page.wait_for_function("""() => {
      const el = document.querySelector('#ppParkExpand .park-card.pp-best-detail-outline');
      const panel = el?.closest('.pp-expand-panel');
      return !!panel && getComputedStyle(el).borderTopWidth !== getComputedStyle(panel).borderTopWidth;
    }""")
    await expect(sparkle).to_have_count(1)
    await expect(sparkle).to_have_attribute('aria-hidden', 'true')
    await expect(sparkle.locator('.pp-best-star:visible')).to_have_count(0)
    await expect(overview_sparkle).to_have_count(0)
    assert await sparkle.evaluate("el => getComputedStyle(el).pointerEvents") == 'none'
    await page.emulate_media(reduced_motion='no-preference')
    await page.evaluate('ParkPulseMotion.setEnabled(true)')
    await sparkle.evaluate("""el => {
      window.detailSparkleStarts = [];
      el.addEventListener('animationstart', event => detailSparkleStarts.push(event.animationName));
    }""")
    await page.wait_for_function("detailSparkleStarts.includes('ppBestEdgeGlint')")
    assert await page.evaluate("detailSparkleStarts.every(name => name === 'ppBestEdgeGlint')")
    await expect(page.locator('#bestParkBanner .pp-best-star:visible')).to_have_count(0)
    await page.evaluate('ParkPulseMotion.setEnabled(false)')
    await expect(sparkle.locator('.pp-best-star:visible')).to_have_count(0)
    assert await sparkle.evaluate("el => el.getAnimations({subtree:true}).length") == 0
    await expect(gold).to_have_count(1)

    # A fresh report recreates the detailed card. Reattach only once; a
    # later winner change must clear this rim even while the drawer stays open.
    await gold.evaluate('el => window.originalExpandedWinner = el')
    await page.evaluate('renderCards()')
    await page.wait_for_function('!window.originalExpandedWinner.isConnected')
    await expect(gold).to_have_count(1)
    await expect(sparkle).to_have_count(1)
    await page.evaluate("""() => {
      window.detailGoldOriginalData = parkData;
      parkData = structuredClone(parkData);
      parkData.parks.epcot.rides[0].wait_time = 5;
      PPUI.snapshot.schedule();
    }""")
    await expect(gold).to_have_count(0)
    await expect(sparkle).to_have_count(0)
    await expect(details).to_be_visible()
    await page.keyboard.press('Escape')
    await expect(details).to_be_hidden()
    await expect(overview_sparkle).to_have_count(1)
    await mk.click()
    await expect(details).to_be_visible()
    await expect(gold).to_have_count(0)
    # The old selected-park marker is often Magic Kingdom even when EPCOT
    # has won. It must not supply a second, thinner gold outline.
    nonwinner = details.locator('.park-card[data-park-key="magic_kingdom"]')
    await expect(nonwinner).to_have_class(re.compile(r'\bactive\b'))
    normal_border = await mk.evaluate("el => getComputedStyle(el).borderTopColor")
    await expect(nonwinner).to_have_css('border-top-color', normal_border)
    await expect(nonwinner).to_have_css('border-top-width', '1px')
    await page.keyboard.press('Escape')
    await expect(details).to_be_hidden()
    await epcot.click()
    await expect(gold).to_have_attribute('data-park-key', 'epcot')
    await page.evaluate("parkData.updated_at = '2026-12-08T15:30:00Z'; PPUI.snapshot.schedule()")
    await expect(gold).to_have_count(0)
    await expect(sparkle).to_have_count(0)
    await page.keyboard.press('Escape')
    await expect(details).to_be_hidden()
    await page.evaluate('parkData = window.detailGoldOriginalData; PPUI.snapshot.schedule()')
    await expect(page.locator('#ppCompactOverview .pp-best-park-outline')).to_have_attribute(
        'data-park', 'magic_kingdom')
    await page.emulate_media(reduced_motion='reduce')
    await page.evaluate('ParkPulseMotion.setEnabled(true)')
    print('PASS detailed winner outline, edge sparkle, refresh, winner change and stale report')


async def verify(browser, width, height, theme, chart):
    context = await browser.new_context(
        viewport={'width': width, 'height': height}, color_scheme=theme, is_mobile=width == 390,
        reduced_motion='reduce', timezone_id='America/New_York',
    )
    page = await context.new_page()
    page.set_default_timeout(8000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    await page.clock.set_fixed_time(NOW)
    requests = Counter()
    assets = set()
    release_navigation = asyncio.Event()
    release_live = asyncio.Event()
    navigation_failed = False
    live_offline = False
    release_summary = asyncio.Event()
    summary_requested = asyncio.Event()

    async def route_request(route):
        url = urlsplit(route.request.url)
        if url.hostname in (urlsplit(ORIGIN).hostname, 'park-pulse.test'):
            if url.path == '/api/insights/feedback':
                assert route.request.post_data_json == {'helpful': True}
                await route.fulfill(status=204)
                return
            if url.path == '/api/insights':
                payload = route.request.post_data_json
                if payload.get('mode') == 'overview':
                    requests['overview'] += 1
                    assert set(payload) == {'mode', 'tone', 'situation', 'useAI'}
                    await route.fulfill(json={'source': 'ai-assisted', 'line': 'Your feet approve.'})
                    return
                if payload.get('mode') == 'attraction_copy':
                    requests['attractions'] += 1
                    assert set(payload) == {'mode', 'tone', 'pick', 'alternate', 'parkWait', 'favorites'}
                    assert len(payload['favorites']) <= 5 and all(set(row) == {'wait', 'typical'} for row in payload['favorites'])
                    copy = 'My feet vote for [[PICK]].' if payload['tone'] == 'dry' else 'I’d start with [[PICK]].'
                    if payload['tone'] == 'guide' and payload['pick']['favorite']:
                        copy = 'I’d make time for [[PICK]].'
                    if payload['alternate']:
                        copy += ' If the group objects, try [[ALT]].'
                    await route.fulfill(json={'source': 'ai-assisted', 'copy': copy})
                    return
                if payload.get('mode') == 'planner':
                    requests['planner'] += 1
                    await route.fulfill(json={'source': 'ai-assisted', 'summary': 'Obsolete trip', 'detail': 'Wrong date'})
                    return
                requests['insights'] += 1
                await route.fulfill(status=200, json={
                    'source': 'ai-assisted',
                    'summary': 'Recorded waits across the park were about 10 minutes shorter on average for Option A (Magic Kingdom on Tue, Dec 1).',
                    'detail': 'Pick a few must-do rides to see if they change the call.',
                })
                return
            if url.path == '/assets/js/nav.js':
                await release_navigation.wait()
                if navigation_failed:
                    await route.fulfill(status=503)
                    return
            file = PUBLIC / (url.path.lstrip('/') or 'index.html')
            assets.add(url.path)
            await route.fulfill(
                status=200 if file.is_file() else 404,
                body=file.read_bytes() if file.is_file() else b'',
                content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream',
            )
            return
        if route.request.url == CHART_URL:
            requests['chart'] += 1
            await route.fulfill(body=chart, content_type='application/javascript')
            return
        if not url.path.startswith('/api/'):
            await route.fulfill(body='', content_type='text/css')
            return

        path = url.path.removeprefix('/api/')
        query = parse_qs(url.query)
        requests[path + ('?' + url.query if url.query else '')] += 1
        if path == 'live-wait-times':
            await release_live.wait()
            if live_offline:
                await route.fulfill(status=503, json={}, headers={'Access-Control-Allow-Origin': '*'})
                return
        if path == 'history-calendar' and query['month'][0] < '2026-11':
            await route.fulfill(status=404, json={'error': 'month_outside_supported_history'},
                                headers={'Access-Control-Allow-Origin': '*'})
            return
        if path == 'historical-summary':
            summary_requested.set()
            await release_summary.wait()
        day = query.get('day', [''])[0]
        empty_day = {
            'schema_version': 1, 'ride': query.get('ride', [''])[0], 'day': day,
            'status': 'no_graph', 'points': [], 'point_timestamp_unit': 'epoch_seconds',
        }
        response = {
            'live-wait-times': live_fixture,
            'historical-summary': lambda: {'updated_at': STAMP, 'rides': {
                ride: {'name': value['name'], 'buckets': {'tue_11': {'avg_wait': 25, 'samples': 50}}}
                for ride, value in RIDES.items()
            }},
            'history-24h': lambda: {'updated_at': STAMP, 'rides': {
                ride: {'name': value['name'], 'points': POINTS} for ride, value in RIDES.items()
            }},
            'weather': lambda: {'schema_version': 1, 'updated_at': STAMP, 'parks': {}},
            'closure-events': lambda: {'schema_version': 1, 'updated_at': STAMP, 'events': [{
                'park_id': 6, 'ride_id': 1, 'category': 'temporary', 'state': 'completed',
                'first_closed_at': '2026-12-08T15:10:00Z', 'last_closed_at': '2026-12-08T15:15:00Z',
                'first_reopened_at': '2026-12-08T15:20:00Z',
            }]},
            'history-calendar': lambda: month_fixture(query['month'][0]),
            'ride-history': lambda: {'days': {}},
            'ride-history-day': lambda: empty_day,
        }.get(path)
        headers = {'Access-Control-Allow-Origin': '*'}
        if response:
            await route.fulfill(json=response(), headers=headers)
        else:
            await route.fulfill(status=404, headers=headers)

    await page.route('**/*', route_request)
    try:
        classic = ORIGIN + '/?layout=classic'
        await page.goto(classic, wait_until='commit')
        await expect(page.locator('#ppStartupMessage')).to_have_text('Loading dashboard…')
        await expect(page.locator('#ppStartupMessage')).to_be_visible()
        await expect(page.locator('#weatherPanel')).to_be_hidden()
        await expect(page.locator('#ridesPanel')).to_be_hidden()
        await expect(page.locator('#themeToggleBtn')).to_be_hidden()
        await expect(page.locator('#ppNavigation')).to_have_count(0)
        release_navigation.set()
        await expect(page.locator('#ppNavigation')).to_be_visible()
        await expect(page.locator('#ppCompactOverview')).to_be_visible()
        await expect(page.locator('#ppStartup')).to_have_count(0)
        release_live.set()
        await asyncio.wait_for(summary_requested.wait(), timeout=5)
        await expect(page.locator('[data-park=magic_kingdom] .pp1b-value')).to_have_text('20 min')
        assert requests['history-24h'] == requests['closure-events'] == requests['chart'] == 0, requests
        assert f'/images/logo_{theme}.png' in assets
        assert f'/images/logo_{"light" if theme == "dark" else "dark"}.png' not in assets
        release_summary.set()
        await page.wait_for_function("historicalSummary?.updated_at === " + repr(STAMP))

        redraws = await page.evaluate("""async () => {
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          let renders = 0, weatherChanges = 0;
          const original = renderAll;
          const observer = new MutationObserver(records => { weatherChanges += records.length; });
          observer.observe(document.getElementById('weatherContent'), { childList: true, subtree: true });
          window.renderAll = (...args) => { renders++; return original(...args); };
          try {
            await fetchLiveData();
            updateTimestamp();
            await new Promise(requestAnimationFrame);
            return [renders, weatherChanges];
          } finally {
            window.renderAll = original;
            observer.disconnect();
          }
        }""")
        assert redraws == [0, 0], redraws

        dock = page.get_by_role('navigation', name='Main navigation')
        switch = page.get_by_role('navigation', name='Trends views')
        compare_root = page.locator('#ppParkCompare')
        await expect(dock.get_by_role('link')).to_have_count(5)
        await expect(page.locator('[data-pp-pane=overview] #ppParkCompare')).to_have_count(0)
        await expect(page.get_by_role('heading', name='Compare park days')).to_be_hidden()
        assert await page.evaluate("""() => {
          const root = getComputedStyle(document.documentElement);
          return root.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
            root.overscrollBehaviorY === 'none' && getComputedStyle(document.body).overscrollBehaviorY === 'none';
        }""")
        logo = page.locator('#ppNavigation .pp-tab-center .pp-tab-icon')
        orbit = "el => getComputedStyle(el.querySelector('.pp-dock-ripple')).animationName"
        assert 'ppDockOrbit' not in await logo.evaluate(orbit)
        await page.emulate_media(reduced_motion='no-preference')
        await page.evaluate('ParkPulseMotion.setEnabled(true)')
        await page.wait_for_function("getComputedStyle(document.querySelector('#ppNavigation .pp-dock-ripple')).animationName.includes('ppDockOrbit')")
        assert await logo.evaluate("""el => {
          const wave = el.querySelector('.pp-dock-ripple');
          const path = wave.querySelector('path');
          const uses = [...wave.querySelectorAll('use')];
          const orbit = wave.getAnimations().find(a => a.animationName === 'ppDockOrbit');
          return !!path.getAttribute('d') && uses.length === 2 &&
            uses.every(use => use.getAttribute('href') === '#' + path.id) &&
            orbit?.effect.getTiming().duration === 4800 &&
            getComputedStyle(wave).animationIterationCount === 'infinite';
        }""")
        await page.evaluate('ParkPulseMotion.setEnabled(false)')
        assert 'ppDockOrbit' not in await logo.evaluate(orbit)
        await page.evaluate('ParkPulseMotion.setEnabled(true)')
        await page.emulate_media(reduced_motion='reduce')
        assert 'ppDockOrbit' not in await logo.evaluate(orbit)
        pulse_bounds = await page.evaluate("""() => {
          const pane = document.querySelector('[data-pp-pane=overview]');
          const dock = document.querySelector('#ppNavigation .pp-tab-center .pp-tab-icon');
          return { bottom: pane.getBoundingClientRect().bottom, dock: dock.getBoundingClientRect().top };
        }""")
        assert pulse_bounds['bottom'] <= pulse_bounds['dock'], (width, height, pulse_bounds)
        if width == 390:
            # Simulate a phone whose small viewport is shorter than its full screen.
            cdp = await context.new_cdp_session(page)
            await cdp.send('Emulation.setSmallViewportHeightDifferenceOverride', {'difference': 54})
            await cdp.send('Emulation.setSafeAreaInsetsOverride', {'insets': {'bottom': 32}})
            # CDP acknowledges the override before Chromium's next style/layout
            # update. Wait for the real env() inset to reach the dock, rather
            # than sampling the previous 10px position during that frame.
            await page.wait_for_function('''() => Math.abs(innerHeight -
                document.querySelector('#ppNavigation').getBoundingClientRect().bottom - 42) < 1''')
            toggle = page.locator('#bestParkBanner .pp-best-toggle')
            await expect(toggle).to_be_visible()
            assert requests['overview'] == 0
            for expanded in ('false', 'true', 'false'):
                if await toggle.get_attribute('aria-expanded') != expanded:
                    await toggle.click()
                await expect(toggle).to_have_attribute('aria-expanded', expanded)
                if expanded == 'true':
                    await expect(page.locator('.pp-best-reason')).to_contain_text('Your feet approve.')
                    await expect(page.locator('.pp-best-reason')).to_contain_text('20% below usual')
                    badge = toggle.locator('.pp-best-assisted')
                    await expect(badge).to_be_visible()
                    await expect(badge).to_contain_text('AI-assisted')
                    assert await page.locator('#bestParkBanner').evaluate('''banner => {
                      const rect = s => banner.querySelector(s).getBoundingClientRect();
                      const name = rect('.best-park-title'), badge = rect('.pp-best-assisted');
                      const facts = rect('.pp-best-facts'), link = rect('.pp-best-link');
                      return badge.left >= name.right && badge.top < name.bottom &&
                        link.left >= facts.right && link.top < facts.bottom && link.bottom > facts.top &&
                        banner.scrollWidth <= banner.clientWidth;
                    }''')
                    assert requests['overview'] == 1
                    await page.wait_for_function('''() =>
                      document.querySelector('#bestParkBanner .pp-best-link').getBoundingClientRect().bottom <=
                      document.querySelector('#ppNavigation .pp-tab-center .pp-tab-icon').getBoundingClientRect().top''')
                bounds = await dock.evaluate("""dock => ({
                    bottom: innerHeight - dock.getBoundingClientRect().bottom,
                    pageHeight: document.body.offsetHeight,
                    viewport: innerHeight
                })""")
                assert bounds['pageHeight'] >= bounds['viewport'], (expanded, bounds)
                assert abs(bounds['bottom'] - 42) < 1, (expanded, bounds)
            await cdp.send('Emulation.setSmallViewportHeightDifferenceOverride', {'difference': 0})
            await cdp.send('Emulation.setSafeAreaInsetsOverride', {'insets': {}})
            await cdp.detach()
        # The outline is visible in every theme and exactly one quadrant matches
        # the banner's recommendation, even when reduced-motion is on.
        winner = page.locator('#ppCompactOverview .pp-best-park-outline')
        await expect(winner).to_have_count(1)
        await expect(winner).to_have_attribute('data-park', 'magic_kingdom')
        await expect(winner).to_have_attribute('aria-description', 'Best Park Right Now')
        assert await winner.evaluate("el => getComputedStyle(el).borderColor") == (
            'rgb(201, 130, 0)' if theme == 'light' else 'rgba(255, 209, 102, 0.75)')
        assert await winner.evaluate("el => parseFloat(getComputedStyle(el).borderTopWidth) >= 2")
        assert await page.locator('#bestParkBanner').evaluate(
            "el => parseFloat(getComputedStyle(el).borderTopWidth) >= 2")
        if width in (390, 1280):
            await verify_best_glint(page)
            await verify_detail_gold(page)
        # Each tile has its own artwork before any interaction.
        overview = page.locator('#ppCompactOverview .pp1b-card')
        images = await overview.evaluate_all(
            "(cards) => cards.map(card => getComputedStyle(card).backgroundImage)"
        )
        assert len(images) == 4
        assert await overview.evaluate_all("""cards => cards.every(card => {
          const style = getComputedStyle(card);
          return style.backgroundOrigin.split(',').every(value => value.trim() === 'border-box') &&
                 style.backgroundClip.split(',').every(value => value.trim() === 'border-box') &&
                 getComputedStyle(card, '::before').content === 'none';
        })""")
        for image, prefix in zip(images, ('MK', 'EPCOT', 'HS', 'AK')):
            assert f'{prefix}Card{theme.title()}-small.webp' in image, image
        if width == 390:
            await page.emulate_media(reduced_motion='no-preference')
            await page.wait_for_function('ParkPulseMotion.enabled')
        tile = page.locator('#ppCompactOverview .pp1b-card[data-park=magic_kingdom]')
        await tile.click()
        details = page.locator('#ppParkExpand')
        await expect(details).to_be_visible()
        moving_art = details.locator('.pp-expand-art')
        assert f'MKCard{theme.title()}-small.webp' in await moving_art.evaluate('el => getComputedStyle(el).backgroundImage')
        if width == 390:
            # Scrub the expanding layer, then tap away before opening completes.
            opacity = await details.evaluate('''node => {
              for (const a of node.getAnimations({subtree:true})) {
                a.pause();
                a.currentTime = 120;
              }
              return getComputedStyle(node.querySelector('.pp-expand-art')).opacity;
            }''')
            assert float(opacity) > .9
        else:
            assert await moving_art.evaluate('el => el.getAnimations().length') == 0
        await page.mouse.click(3, 100)
        await expect(details).to_be_hidden()
        await expect(tile).to_be_focused()
        if width == 390:
            await tile.click()
            await page.wait_for_selector('#ppParkExpand:not([data-motion])')
            await page.keyboard.press('Escape')
            await expect(details).to_be_hidden()
            await page.emulate_media(reduced_motion='reduce')
        await dock.get_by_role('link', name='Trends').click()
        await switch.get_by_role('link', name='History').click()
        await expect(dock.get_by_role('link', name='Trends')).to_have_attribute('aria-current', 'page')
        await page.emulate_media(reduced_motion='no-preference')
        await page.evaluate('ParkPulseMotion.setEnabled(true)')
        assert 'ppDockOrbit' not in await logo.evaluate(orbit)
        await page.emulate_media(reduced_motion='reduce')

        await expect(switch.get_by_role('link', name='History')).to_have_attribute('aria-current', 'page')
        await expect(compare_root).to_be_hidden()
        assert requests['history-calendar?month=2026-12'] == 0
        await page.locator('#ppParkPicker').get_by_role('button', name='Magic Kingdom').click()
        await expect(page.locator('.pp-event-badge')).to_have_count(1)
        assert requests['history-calendar?month=2026-12'] == 1, requests
        await page.locator('label[for=ppAllParks]').click()
        await page.locator('[data-pp-allday="2026-12-01"]').click()
        await expect(page.locator('#ppDayOverview')).to_contain_text('30 min')
        await expect(page.locator('.pp-event-badge')).to_have_count(0)
        await page.locator('#ppHistoryAttraction').select_option('2')
        await page.locator('[data-pp-allday="2026-12-01"]').click()
        await page.get_by_role('button', name='View graph').click()
        await expect(page.locator('#rideModalLand')).to_contain_text('EPCOT')
        await expect(page.locator('#rideModalDayLabel')).to_contain_text('Dec 1')
        await page.locator('#rideModalOverlay .pp-ride-chart-expand').click()
        await expect(page.locator('#rideModalTimeline')).to_be_visible()
        await expect(page.locator('#rideModalNoHistory')).to_be_visible()
        await expect(page.locator('#rideModalTimeline .pp-ride-inspect')).to_be_hidden()
        await expect(page.locator('#rideModalTimeline .pp-ride-timeline-gaps')).to_contain_text('Not enough readings')
        await expect(page.locator('#rideModalDayLabel')).to_contain_text('Dec 1')
        await page.keyboard.press('Escape')
        await expect(page.locator('#rideModalTimeline')).to_be_hidden()
        await page.keyboard.press('Escape')
        assert requests['history-calendar?month=2026-12'] == 1, requests

        await page.get_by_role('button', name='Previous recorded month').click()
        await expect(page.locator('[data-pp-allday="2026-11-01"]')).to_be_visible()
        assert requests['history-calendar?month=2026-11'] == 1, requests
        await page.locator('label[for=ppAllParks]').click()
        await expect(page.locator('.pp-event-badge')).to_have_count(1)
        await page.get_by_role('button', name='Refresh history').click()
        await expect(page.locator('.pp-event-badge')).to_have_count(1)
        assert requests['history-calendar?month=2026-11'] == 2, requests
        await page.get_by_role('button', name='Next recorded month').click()
        await expect(page.locator('[data-pp-day="2026-12-01"]')).to_be_visible()
        assert requests['history-calendar?month=2026-12'] == 1, requests

        await switch.get_by_role('link', name='Today').click()
        await expect(switch.get_by_role('link', name='Today')).to_have_attribute('aria-current', 'page')
        await expect(page.locator('#ppCalendar')).to_be_hidden()
        await expect(compare_root).to_be_hidden()
        await page.wait_for_function("chartInstance?.width > 0 && history24h?.rides?.['1'] && ParkClosureUI.getPayload()")
        await page.wait_for_function("chartInstance?.$pc?.events.length === 1")
        assert requests['history-24h'] == requests['closure-events'] == requests['chart'] == 1, requests
        if width == 390:
            await page.emulate_media(reduced_motion='no-preference')
            await page.wait_for_function('ParkPulseMotion.enabled')
            await page.evaluate('''() => {
              window.trendsProbe = { heatmaps: 0, snapshots: [], glides: 0, calendar: document.querySelector('#ppCalendar').firstElementChild };
              const draw = renderHeatmap;
              window.renderHeatmap = (...args) => {
                trendsProbe.heatmaps++;
                return draw(...args);
              };
              const animate = Element.prototype.animate;
              Element.prototype.animate = function (keyframes, options) {
                if (this.classList.contains('pp-trends-indicator')) trendsProbe.glides++;
                return animate.call(this, keyframes, options);
              };
              const start = document.startViewTransition.bind(document);
              document.startViewTransition = (update) => {
                const transition = start(update);
                transition.ready.then(() => {
                  const offset = document.documentElement.style.getPropertyValue('--pp-trends-offset');
                  const frames = document.getAnimations()
                    .filter(animation => animation.animationName?.startsWith('pp-trends-slide-'))
                    .map(animation => [animation.animationName, animation.effect.getTiming().duration,
                      animation.effect.getKeyframes().map(frame => [frame.opacity, frame.transform])])
                    .sort();
                  const root = document.documentElement;
                  const group = (name) => getComputedStyle(root, '::view-transition-group(' + name + ')');
                  const dock = document.getElementById('ppNavigation');
                  const dockImage = getComputedStyle(root, '::view-transition-new(pp-trends-dock)');
                  trendsProbe.snapshots.push({ offset, frames, dock: {
                    name: getComputedStyle(dock).viewTransitionName,
                    abovePanels: Number(group('pp-trends-dock').zIndex) >
                      (Number(group('pp-trends').zIndex) || 0),
                    animation: dockImage.animationName,
                    opacity: dockImage.opacity,
                  }});
                }, () => {});
                return transition;
              };
            }''')
            await switch.get_by_role('link', name='History').click()
            await page.wait_for_function('trendsProbe.snapshots.length === 1')
            await page.wait_for_function("!document.documentElement.classList.contains('pp-trends-transition')")
            await expect(page.locator('#ppCalendar')).to_be_visible()
            assert await page.evaluate("trendsProbe.calendar === document.querySelector('#ppCalendar').firstElementChild")
            await switch.get_by_role('link', name='Today').click()
            await page.wait_for_function('trendsProbe.snapshots.length === 2')
            await page.wait_for_function("!document.documentElement.classList.contains('pp-trends-transition')")
            snapshots = await page.evaluate('trendsProbe.snapshots')
            assert [item['offset'] for item in snapshots] == ['100%', '-100%'], snapshots
            assert all(item['dock'] == {
                'name': 'pp-trends-dock', 'abovePanels': True, 'animation': 'none', 'opacity': '1',
            } for item in snapshots), snapshots
            assert await page.locator('#ppNavigation').evaluate(
                "(dock) => getComputedStyle(dock).viewTransitionName === 'none'"
            )
            for snapshot, opposite in zip(snapshots, ['-100%', '100%']):
                assert snapshot['frames'] == [
                    ['pp-trends-slide-in', 240, [['1', 'translateX(' + snapshot['offset'] + ')'], ['1', 'translateX(0px)']]],
                    ['pp-trends-slide-out', 240, [['1', 'translateX(0px)'], ['1', 'translateX(' + opposite + ')']]],
                ], snapshots
            glides = await page.evaluate('trendsProbe.glides')
            assert glides == 2, glides
            assert await page.evaluate('trendsProbe.heatmaps') == 2

            # Changing tabs again midway through a slide must settle on the newest route.
            await switch.get_by_role('link', name='History').click()
            await page.wait_for_function('trendsProbe.snapshots.length === 3')
            await switch.get_by_role('link', name='Today').click()
            await expect(switch.get_by_role('link', name='Today')).to_have_attribute('aria-current', 'page')
            await page.wait_for_function("!document.documentElement.classList.contains('pp-trends-transition')")
            await expect(page.locator('#ppCalendar')).to_be_hidden()

            await page.evaluate('document.startViewTransition = undefined; trendsProbe.glides = 0')
            await switch.get_by_role('link', name='History').click()
            await page.wait_for_function('trendsProbe.glides === 1')
            await expect(page.locator('#ppCalendar')).to_be_visible()
            await switch.get_by_role('link', name='Today').click()
            await page.wait_for_function('trendsProbe.glides === 2')
            await expect(page.locator('#ppCalendar')).to_be_hidden()
            await page.emulate_media(reduced_motion='reduce')
            await page.wait_for_function('!ParkPulseMotion.enabled')
            await switch.get_by_role('link', name='History').click()
            await expect(page.locator('#ppCalendar')).to_be_visible()
            await switch.get_by_role('link', name='Today').click()
            await expect(page.locator('#ppCalendar')).to_be_hidden()
            assert await page.evaluate('trendsProbe.glides') == 2
        await page.get_by_role('link', name='Attractions').click()
        await expect(compare_root).to_be_hidden()
        await expect(page.locator('#ridesBody .ride-row')).to_have_count(1)
        queue_filter = page.get_by_role('button', name='Favorites only')
        await expect(queue_filter).to_have_attribute('aria-pressed', 'false')
        assert await queue_filter.evaluate('''el => {
          const controls = el.parentElement;
          const search = controls.querySelector('input');
          return controls.scrollWidth <= controls.clientWidth &&
            search.getBoundingClientRect().right <= el.getBoundingClientRect().left;
        }''')
        await queue_filter.press('Enter')
        await expect(queue_filter).to_have_attribute('aria-pressed', 'true')
        await expect(page.locator('#ridesBody .ride-row')).to_have_count(0)
        await expect(page.locator('#ridesBody')).to_contain_text('No favorites saved')
        await expect(page.locator('#ppAttractionFavorites')).to_be_visible()
        await queue_filter.click()
        await expect(queue_filter).to_have_attribute('aria-pressed', 'false')
        await expect(page.locator('#ridesBody .ride-row')).to_have_count(1)
        await page.locator('#rideSearch').fill('not present')
        await expect(page.locator('#ridesBody .ride-row')).to_have_count(0)
        await page.locator('#rideSearch').fill('')
        await page.locator('#ridesBody .ride-row').first.click()
        await page.wait_for_function('sparklineInstance?.width > 0')
        await page.keyboard.press('Escape')

        if width == 390:
            # A live report can arrive after a direct route initially hid the panel.
            await page.evaluate('''() => {
              document.getElementById('ridesPanel').hidden = true;
              document.getElementById('ridesBody').replaceChildren();
              PulseInsights.attractions(null);
              renderAll();
            }''')
            await expect(page.locator('#ridesBody .ride-row')).to_have_count(1)
            await expect(page.locator('#ppAttractionFavorites')).to_be_visible()
            advice = page.locator('#ppAttractionInsights')
            await expect(advice).to_be_visible()
            assert requests['attractions'] == 0
            await page.evaluate("""() => {
              window.rideFixture = { park: parkData.parks[activeParkKey], rides: parkData.parks[activeParkKey].rides };
              const {park, rides} = rideFixture;
              const sample = {land:'Test Land', is_open:true, last_updated:parkData.updated_at};
              park.rides = [
                ...rides.map(ride => ({...ride, wait_time:15})),
                {...sample, id:'97', name:'Short Loop', wait_time:5},
                {...sample, id:'98', name:'Old Report Ride', wait_time:1, last_updated:'2026-12-08T14:00:00Z'},
                {...sample, id:'99', name:'Closed Ride', wait_time:2, is_open:false},
                {...sample, id:'355', name:'Swiss Family Treehouse', wait_time:1},
                {...sample, id:'13764', name:"Casey Jr. Splash 'N' Soak Station", wait_time:1},
                {...sample, id:'13763', name:'Cinderella Castle', wait_time:1},
                {...sample, id:'1188', name:'Main Street Vehicles', wait_time:1}
              ];
              renderRideRows(park);
            }""")
            await advice.locator('summary').press('Enter')
            await expect(advice.locator('.pp-attraction-pick')).to_contain_text('Short Loop at 5 min')
            await expect(advice).not_to_contain_text('Swiss Family Treehouse')
            await expect(advice.locator('.pp-ride-alternative')).to_have_count(0)
            await expect(advice.locator('.pp-attraction-scope')).to_contain_text('Test Land')
            await expect(page.locator('#ridesBody')).to_contain_text('Swiss Family Treehouse')
            await expect(advice.locator('.pp-attraction-source')).to_be_visible()
            await page.locator('#rideSearch').fill('Old Report')
            await expect(advice.locator('.pp-attraction-pick')).to_have_text('No fresh posted standby waits match this search.')
            await expect(advice.locator('.pp-attraction-source')).to_be_hidden()
            await page.locator('#rideSearch').fill('Short Loop')
            await expect(advice.locator('.pp-attraction-scope')).to_contain_text('Matching attractions')
            await expect(advice.locator('.pp-attraction-pick')).to_contain_text('Short Loop')
            favorites = page.locator('#ppAttractionFavorites')
            assert await favorites.evaluate("el => el.previousElementSibling.id === 'ppSelectedParkSnapshot' && !el.parentElement.closest('details')")
            await page.evaluate("""() => {
              const park = rideFixture.park;
              const sample = {land:'Test Land', is_open:true, last_updated:parkData.updated_at};
              const popularId = activeParkKey === 'epcot' ? '10093' : '11527';
              park.rides.find(ride => ride.id === '97').wait_time = 12;
              park.rides.push(
                {...sample, id:popularId, name:'Popular Headliner', wait_time:30},
                {...sample, id:'92', name:'Favorite Flyers', wait_time:28},
                {...sample, id:'93', name:'Favorite Rapids', wait_time:25});
              rideFixture.history = historicalSummary;
              historicalSummary = {...historicalSummary, rides:{
                ...historicalSummary?.rides, [popularId]: {buckets:{[getCurrentBucketKey()]:{avg_wait:55,samples:12}}}}};
              renderRideRows(park);
            }""")
            await advice.locator('summary').press('Enter')
            summary = favorites.locator('summary')
            await expect(favorites).not_to_have_attribute('open', '')
            await expect(favorites.locator('#ppAttractionPriority')).to_be_hidden()
            await summary.press('Enter')
            await expect(favorites).to_have_attribute('open', '')
            check = favorites.get_by_role('checkbox', name='Popular Headliner')
            await check.evaluate("el => { window.favoriteCheckbox = el; }")
            await check.check()
            await expect(check).to_be_checked()
            assert await check.evaluate("el => el === window.favoriteCheckbox")
            rows = page.locator('#ridesBody .ride-row')
            await expect(rows.locator('strong')).to_have_text(['Short Loop'])
            await expect(rows.locator('.pp-queue-favorite')).to_have_count(0)
            await page.locator('#rideSearch').fill('')
            await expect(rows.first.locator('strong')).to_have_text('Popular Headliner')
            await expect(rows.first.locator('.wait-pill')).to_have_text('30 min')
            await expect(rows.first.get_by_role('img', name='Favorite ride')).to_be_visible()
            await page.locator('#rideSearch').fill('Short Loop')
            selector = favorites.locator('#ppAttractionPriority')
            assert not await selector.locator('option').filter(has_text='Popular Headliner').count()
            for excluded in ('Swiss Family Treehouse', "Casey Jr. Splash", 'Cinderella Castle', 'Main Street Vehicles'):
                assert not await selector.locator('option').filter(has_text=excluded).count()
                await expect(advice).not_to_contain_text(excluded)
            await advice.locator('summary').press('Enter')
            await expect(advice.locator('.pp-attraction-pick')).to_contain_text('Popular Headliner at 30 min')
            await expect(advice.locator('.pp-attraction-pick')).to_contain_text('25 min below')
            await expect(advice.locator('.pp-attraction-scope')).to_contain_text('Park-wide waits')
            await selector.select_option('92')
            await selector.select_option('93')
            await expect(advice.locator('.pp-attraction-source')).to_be_visible()
            await page.locator('#rideSearch').fill('')
            for direction, expected in [('asc', ['Favorite Rapids', 'Favorite Flyers', 'Popular Headliner']),
                                        ('desc', ['Popular Headliner', 'Favorite Flyers', 'Favorite Rapids'])]:
                await page.evaluate("""dir => {
                  if (!rideFixture.sort) rideFixture.sort = [sortField, sortDir];
                  sortField = 'wait_time';
                  sortDir = dir;
                  renderRideRows(rideFixture.park);
                }""", direction)
                for index, name in enumerate(expected):
                    await expect(rows.nth(index).locator('strong')).to_have_text(name)
                other_waits = await rows.evaluate_all("""els => els
                  .filter(row => !row.querySelector('.pp-queue-favorite'))
                  .map(row => Number.parseInt(row.querySelector('.wait-pill')?.textContent ?? '-1', 10))""")
                assert other_waits == sorted(other_waits, reverse=direction == 'desc')
            # Favorites-only is a queue view, not a change to the Insights evidence.
            await queue_filter.click()
            await expect(queue_filter).to_have_attribute('aria-pressed', 'true')
            await expect(rows.locator('strong')).to_have_text(
                ['Popular Headliner', 'Favorite Flyers', 'Favorite Rapids'])
            await expect(page.locator('#ridesBody .special-group-row')).to_have_count(0)
            await expect(advice.locator('.pp-attraction-scope')).to_contain_text('Park-wide waits')
            await expect(favorites).to_be_visible()
            await page.locator('#rideSearch').fill('Rapids')
            await expect(rows.locator('strong')).to_have_text(['Favorite Rapids'])
            await page.locator('#rideSearch').fill('Short Loop')
            await expect(rows).to_have_count(0)
            await expect(page.locator('#ridesBody')).to_contain_text('No favorites match your search')
            await page.locator('#rideSearch').fill('')
            # Current report may temporarily omit selected favorites; keep their picks.
            await page.evaluate('''() => {
              rideFixture.current = rideFixture.park.rides;
              const ids = new Set(PulseInsights.savedFavorites(activeParkKey));
              rideFixture.park.rides = rideFixture.current.filter(r => !ids.has(String(r.id)));
              renderRideRows(rideFixture.park);
            }''')
            await expect(page.locator('#ridesBody')).to_contain_text('No saved favorites in this report')
            await expect(favorites.locator('#ppAttractionCount')).to_have_text('3 / 5')
            await page.evaluate('rideFixture.park.rides = rideFixture.current; renderRideRows(rideFixture.park)')
            await expect(rows).to_have_count(3)
            # Remember the view per park, but start in All on a different park.
            original_route = await page.evaluate('location.hash')
            other_park = await page.evaluate("activeParkKey === 'epcot' ? 'magic_kingdom' : 'epcot'")
            await page.evaluate("park => location.hash = '#/park/' + park + '/attractions'", other_park)
            await page.wait_for_function('park => activeParkKey === park', arg=other_park)
            await expect(queue_filter).to_have_attribute('aria-pressed', 'false')
            await expect(rows).to_have_count(1)
            await page.evaluate('route => location.hash = route', original_route)
            await page.wait_for_function('park => activeParkKey !== park', arg=other_park)
            await expect(queue_filter).to_have_attribute('aria-pressed', 'true')
            await expect(rows).to_have_count(3)
            # Park navigation legitimately remounts that park's preset checkbox.
            await check.evaluate("el => { window.favoriteCheckbox = el; }")
            await queue_filter.click()
            await expect(queue_filter).to_have_attribute('aria-pressed', 'false')
            await expect(rows.first.locator('strong')).to_have_text('Popular Headliner')
            await expect(rows.filter(has_text='Short Loop')).to_have_count(1)

            await page.evaluate('[sortField, sortDir] = rideFixture.sort')
            await page.locator('#rideSearch').fill('Short Loop')
            await page.evaluate("""() => {
              const slider = document.getElementById('ppInsightVoice');
              rideFixture.voice = slider.value;
              slider.value = 3; slider.dispatchEvent(new Event('input'));
              rideFixture.park.rides.find(ride => ride.id === '97').wait_time = 3;
              renderRideRows(rideFixture.park);
            }""")
            await expect(advice.locator('.pp-attraction-pick')).to_contain_text('Short Loop at 3 min')
            await expect(advice.locator('.pp-attraction-pick')).to_contain_text('On your list · Popular Headliner at 30 min')
            await expect(advice.locator('.pp-attraction-pick')).to_contain_text('My feet vote for Short Loop')
            await expect(advice.locator('.pp-attraction-source')).to_be_visible()
            paragraph = await advice.locator('.pp-attraction-pick').inner_text()
            assert paragraph.count('Popular Headliner') == 1 and paragraph.count('Short Loop') == 1
            await expect(advice.locator('.pp-attraction-favorites')).to_contain_text('Favorite Flyers · 28 min')
            await expect(advice.locator('.pp-attraction-favorites')).to_contain_text('Favorite Rapids · 25 min')
            await expect(advice).not_to_contain_text('A detached joke must not show.')
            await selector.select_option('99')
            await expect(advice.locator('.pp-attraction-unavailable')).to_contain_text('Closed Ride')
            await selector.select_option('98')
            await expect(favorites.locator('#ppAttractionCount')).to_have_text('5 / 5')
            await expect(selector).to_be_disabled()
            await page.locator('#rideSearch').fill('')
            await check.uncheck()
            await expect(rows.filter(has_text='Popular Headliner').get_by_role('img', name='Favorite ride')).to_have_count(0)
            await page.locator('#rideSearch').fill('Short Loop')
            await expect(selector).to_be_enabled()
            assert await check.evaluate("el => el === window.favoriteCheckbox")
            await summary.press('Space')
            await expect(selector).to_be_hidden()
            await expect(favorites.locator('#ppAttractionCount')).to_have_text('4 / 5')
            await summary.click()
            await expect(selector).to_be_visible()
            assert await page.evaluate("""() => JSON.parse(localStorage.pp_attraction_priorities)[activeParkKey]""") == ['92', '93', '99', '98']
            await page.locator('#rideSearch').fill('')
            await queue_filter.click()
            await expect(rows).to_have_count(4)
            for name in ('Favorite Flyers', 'Favorite Rapids', 'Closed Ride', 'Old Report Ride'):
                await favorites.get_by_role('button', name='Remove ' + name).click()
            await expect(rows).to_have_count(0)
            await expect(page.locator('#ridesBody')).to_contain_text('No favorites saved')
            await queue_filter.click()
            await expect(rows.first).to_be_visible()
            await advice.locator('summary').press('Enter')
            await page.evaluate("""() => {
              const slider = document.getElementById('ppInsightVoice');
              slider.value = rideFixture.voice;
              slider.dispatchEvent(new Event('input'));
            }""")
            await page.evaluate('historicalSummary = rideFixture.history')
            await page.evaluate('rideFixture.park.rides = rideFixture.rides')
            await page.locator('#rideSearch').fill('')

        schedule_result = await page.evaluate("""() => {
          const park = {hours: {day:'2026-12-08', open:'09:00', close:'18:00'}, rides:[]};
          const date = (iso) => curveET(new Date(iso));
          const ordinary = getParkPhase('magic_kingdom', park, date('2026-12-09T04:45:00Z'));
          const event = {name: 'Special Ticketed Event', isTicketed:true, open:'19:30', close:'00:30'};
          const scheduled = { ...park, hours: { ...park.hours, specialEvent:event } };
          const during = getParkPhase('magic_kingdom', scheduled, date('2026-12-09T02:00:00Z'));
          const overnight = getParkPhase('magic_kingdom', scheduled, date('2026-12-09T05:15:00Z'));
          const after = getParkPhase('magic_kingdom', scheduled, date('2026-12-09T05:30:00Z'));
          return [ordinary.phase, !!ordinary.specialEvent, !!during.specialEvent,
            !!overnight.specialEvent, !!after.specialEvent];
        }""")
        assert schedule_result == ['closed-for-day', False, True, True, False], schedule_result

        await page.goto(classic + '#/park/epcot/trends', wait_until='domcontentloaded')
        await page.wait_for_function("chartInstance?.width > 0 && activeParkKey === 'epcot'")
        before = requests['live-wait-times']
        await page.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, value: true })")
        await page.clock.set_fixed_time(NOW.replace(minute=6))
        await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        assert requests['live-wait-times'] == before
        async with page.expect_request('**/api/live-wait-times'):
            await page.evaluate("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))")
        assert not errors, errors

        await dock.get_by_role('link', name='More').click()
        pills = page.locator('#weatherPanel .pp-details-pill, #pcClosureSummary .pp-details-pill')
        await expect(page.locator('#pcClosureSummary button.pp-details-pill')).to_be_visible()
        for step, label in enumerate(('Show details', 'Hide details', 'Show details')):
            await expect(pills).to_have_text([label, label])
            await page.mouse.move(0, 0)
            await page.wait_for_function('''() => {
              const [weather, closures] = [...document.querySelectorAll('#weatherPanel .pp-details-pill, #pcClosureSummary .pp-details-pill')].map(el => {
                const s = getComputedStyle(el);
                return [s.font, s.backgroundColor, s.color, s.border, s.width, s.height,
                  getComputedStyle(el, '::after').transform, el.getBoundingClientRect().right].join('|');
              });
              return weather === closures;
            }''')
            if step == 2:
                break
            await pills.first.click()
            await pills.last.click()
        await expect(compare_root).to_be_hidden()
        await dock.get_by_role('link', name='Pulse', exact=True).click()
        await expect(compare_root).to_be_hidden()
        await dock.get_by_role('link', name='Compare', exact=True).click()
        await expect(dock.get_by_role('link', name='Compare', exact=True)).to_have_attribute('aria-current', 'page')
        await expect(page.get_by_role('heading', name='Compare park days')).to_be_visible()
        await expect(page.get_by_role('link', name='Back to Pulse')).to_have_count(0)
        await expect(page.locator('#ppHeaderParks')).to_be_hidden()
        for option in ('A', 'B'):
            picker = page.locator('[data-compare-parks="' + option + '"]')
            await expect(picker.get_by_role('radio')).to_have_count(4)
            await expect(picker.get_by_role('radio', name='Magic Kingdom')).to_be_checked()
            assert await picker.locator('label').first.evaluate('(tile) => tile.getBoundingClientRect().height >= 44')

        swap = page.get_by_role('button', name='Swap Option A and Option B')
        await expect(swap).to_be_visible()
        a_box, b_box = await page.locator('#ppCompareForm .pp-compare-options > fieldset').evaluate_all(
            '(fields) => fields.map(field => field.getBoundingClientRect().toJSON())'
        )
        swap_box = await swap.bounding_box()
        if width <= 530:
            assert abs(swap_box['y'] + 22 - (a_box['bottom'] + b_box['top']) / 2) < 1
        else:
            assert abs(swap_box['x'] + 22 - (a_box['right'] + b_box['left']) / 2) < 1
        await swap.focus()
        await page.keyboard.press('Tab')
        await expect(page.locator('[data-compare-parks="B"]').get_by_role('radio', name='Magic Kingdom')).to_be_focused()
        help_button = page.get_by_role('button', name='How Compare works')
        dialog = page.get_by_role('dialog', name='How Compare works')
        await expect(help_button).to_be_visible()
        if width == 390:
            await page.emulate_media(reduced_motion='no-preference')
            await page.evaluate('ParkPulseMotion.setEnabled(true)')
            await page.locator('#ppCompareHelpDialog').evaluate("""node => {
              window.helpDurations = [];
              node.addEventListener('transitionrun', event => {
                if (event.pseudoElement) return;
                const transition = node.getAnimations().find(item => item.transitionProperty === event.propertyName);
                window.helpDurations.push([event.propertyName, transition?.effect.getTiming().duration]);
              });
            }""")
        await help_button.focus()
        await page.keyboard.press('Tab')
        await expect(page.locator('#ppGlobalSettingsButton')).to_be_focused()
        await help_button.focus()
        await page.keyboard.press('Enter')
        await expect(dialog).to_be_visible()
        await expect(dialog.get_by_role('button', name='Close')).to_be_focused()
        assert await page.locator('body').evaluate("(body) => getComputedStyle(body).overflow") == 'hidden'
        assert (await dialog.bounding_box())['y'] + (await dialog.bounding_box())['height'] <= (await dock.bounding_box())['y']
        if width == 390:
            await page.wait_for_function("""['opacity', 'transform'].every(property =>
              helpDurations.some(([name, duration]) => name === property && duration === 260))""")
            await dialog.evaluate('node => Promise.all(node.getAnimations().map(animation => animation.finished))')
        await page.keyboard.press('Escape')
        if width == 390:
            assert await dialog.evaluate("""node => node.open && node.getAnimations().some(
              animation => animation.transitionProperty === 'opacity' && animation.effect.getTiming().duration === 200
            )""")
            await expect(dialog.get_by_role('button', name='Close')).to_be_focused()
        await expect(dialog).to_be_hidden()
        await expect(help_button).to_be_focused()
        await page.keyboard.press('Space')
        await expect(dialog).to_be_visible()
        await page.mouse.click(2, 2)
        await expect(dialog).to_be_hidden()
        await expect(help_button).to_be_focused()
        await page.keyboard.press('Enter')
        await expect(dialog).to_be_visible()
        await page.keyboard.press('Enter')
        await expect(dialog).to_be_hidden()
        await expect(help_button).to_be_focused()
        if width == 390:
            await page.evaluate('ParkPulseMotion.setEnabled(false)')
            await page.keyboard.press('Enter')
            await expect(dialog).to_be_visible()
            assert await dialog.evaluate('node => node.getAnimations().length === 0')
            await page.keyboard.press('Escape')
            assert await page.locator('#ppCompareHelpDialog').evaluate('node => !node.open')
            await page.evaluate('ParkPulseMotion.setEnabled(true)')
            await page.emulate_media(reduced_motion='reduce')
        await page.locator('#ppCompareDayA').evaluate("""input => {
          window.comparePickerOpens = 0;
          input.showPicker = () => { window.comparePickerOpens++; };
        }""")
        await page.locator('label[for="ppCompareDayA"]').click(position={'x': 12, 'y': 8})
        await page.locator('#ppCompareDayA').click(position={'x': 70, 'y': 15})
        assert await page.evaluate('comparePickerOpens') == 2
        if width == 390:
            await page.emulate_media(reduced_motion='no-preference')
            await page.evaluate('ParkPulseMotion.setEnabled(true)')
            await page.locator('[data-compare-parks="B"]').evaluate("""group => {
              const indicator = group.querySelector('.pp-compare-park-indicator');
              window.compareGlides = 0;
              indicator.addEventListener('transitionrun', event => {
                if (event.propertyName === 'transform') window.compareGlides++;
              });
              getComputedStyle(indicator).transform;
            }""")
        before_december = requests['history-calendar?month=2026-12']
        await page.locator('#ppCompareDayA').fill('2026-12-01')
        await page.locator('[data-compare-parks="B"]').get_by_role('radio', name='EPCOT').check()
        await expect(page.locator('[data-compare-park-name="B"]')).to_have_text('EPCOT')
        if width == 390:
            await page.wait_for_function('compareGlides === 1')
            await page.emulate_media(reduced_motion='reduce')
            await page.wait_for_function('!ParkPulseMotion.enabled')
        await page.locator('#ppCompareDayB').fill('2026-12-01')
        await page.get_by_role('button', name='Compare options').click()
        await expect(page.locator('#ppCompareAdvice')).to_have_text('Option A had shorter waits overall.')
        await expect(page.locator('#ppCompareAdvice')).to_have_attribute('data-option', 'A')
        insights = page.get_by_role('button', name='Pulse Insights')
        await expect(insights).to_have_attribute('aria-expanded', 'false')
        assert requests['insights'] == 0
        await insights.focus()
        await page.keyboard.press('Enter')
        await expect(page.locator('.pp-insight-copy')).to_contain_text('AI-assisted')
        if width == 390:
            await page.locator('#ppGlobalSettingsButton').click()
            voice = page.locator('#ppInsightVoice')
            await expect(voice).to_have_attribute('aria-valuetext', 'Friendly Guide')
            await expect(page.locator('.pp-voice-stops button')).to_have_count(5)
            await expect(page.locator('.pp-voice-emoji[aria-hidden=true]')).to_have_text(['➡️', '🙂', '✨', '😏', '🔥'])
            await expect(page.locator('#ppGlobalSettingsDescription')).to_have_count(0)
            await expect(page.locator('#pp1bDisplayPreferences p')).to_have_count(0)
            await voice.press('Home')
            await expect(voice).to_have_attribute('aria-valuetext', 'Direct')
            await page.locator('[data-voice=playful]').click()
            await expect(page.locator('.pp-insight-copy')).to_contain_text('My pick')
            assert await page.evaluate("localStorage.getItem('pp_insight_voice')") == 'playful'
            await voice.press('ArrowRight')
            await expect(voice).to_have_attribute('aria-valuetext', 'Dry Wit')
            await expect(page.locator('.pp-insight-copy')).to_contain_text('railings')
            await voice.press('End')
            await expect(voice).to_have_attribute('aria-valuetext', 'Full Chaos')
            await expect(page.locator('#ppVoiceExample')).to_contain_text('Gary')
            await expect(page.locator('.pp-insight-copy')).to_contain_text('switchbacks')
            assert await page.evaluate("localStorage.getItem('pp_insight_voice')") == 'chaos'
            await page.locator('[data-voice=guide]').click()
            await page.locator('[data-pp-close-settings]').click()
            assert requests['insights'] == 1
        await page.get_by_role('button', name='Helpful', exact=True).focus()
        await page.keyboard.press('Enter')
        await expect(page.locator('.pp-insight-vote')).to_contain_text('Thanks for your feedback')
        await insights.focus()
        await page.keyboard.press('Space')
        await expect(insights).to_have_attribute('aria-expanded', 'false')
        await page.keyboard.press('Enter')
        await expect(page.locator('.pp-insight-copy')).to_contain_text('AI-assisted')
        assert requests['insights'] == 1
        if width == 390:
            # The same model response on return must yield fresh copy with identical facts.
            copy = page.locator('.pp-insight-copy')
            original = await copy.inner_text()
            for minute in (29, 30):
                await page.clock.set_fixed_time(NOW.replace(minute=minute))
                await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
                if minute == 29:
                    assert await copy.inner_text() == original
                    assert requests['insights'] == 1
            await expect(copy).to_contain_text('Check the park waits table')
            await expect(copy).to_contain_text('10 minutes')
            await expect(copy).not_to_contain_text('AI-assisted')
            assert requests['insights'] == 2
            await page.clock.set_fixed_time(NOW.replace(minute=6))
        await page.keyboard.press('Space')
        if width == 390:
            await page.emulate_media(reduced_motion='no-preference')
            await page.evaluate("""() => {
              ParkPulseMotion.setEnabled(true);
              window.compareCrossfades = 0;
              document.getElementById('ppCompareCards').addEventListener('animationstart', event => {
                if (event.animationName === 'pp-compare-crossfade') window.compareCrossfades++;
              });
            }""")
        before_swap = await page.evaluate('history.length')
        a_color = await page.locator('#ppCompareAdvice').evaluate('(pill) => getComputedStyle(pill).backgroundColor')
        await swap.click()
        await expect(page.locator('[data-compare-parks="A"]').get_by_role('radio', name='EPCOT')).to_be_checked()
        await expect(page.locator('#ppCompareAdvice')).to_have_attribute('data-option', 'B')
        b_color = await page.locator('#ppCompareAdvice').evaluate('(pill) => getComputedStyle(pill).backgroundColor')
        assert a_color != b_color
        if width == 390:
            await page.wait_for_function('compareCrossfades === 2')
            await page.emulate_media(reduced_motion='reduce')
        else:
            assert await page.locator('#ppCompareCards article').first.evaluate(
                "(card) => getComputedStyle(card).animationName === 'none'"
            )
        await page.get_by_role('button', name='Compare options').focus()
        await page.keyboard.press('Tab')
        await expect(page.get_by_role('button', name='Share', exact=True)).to_be_focused()
        await page.keyboard.press('Tab')
        await expect(page.get_by_role('button', name='Reset', exact=True)).to_be_focused()
        await expect(page.locator('#ppCompareStatus')).to_have_text('Swapped Option A and Option B.')
        assert await page.evaluate('history.length') == before_swap
        await page.go_back()
        await expect(page).to_have_url(classic + '#/compare')
        await expect(page.locator('#ppCompareResults')).to_be_hidden()
        await page.go_forward()
        await expect(page.locator('#ppCompareAdvice')).to_have_attribute('data-option', 'B')
        await swap.click()
        await expect(page.locator('#ppCompareAdvice')).to_have_attribute('data-option', 'A')
        await page.locator('#ppCompareDayB').fill('2026-12-15')
        await page.get_by_role('button', name='Compare options').click()
        option_a = page.locator('#ppCompareCards article').nth(0)
        option_b = page.locator('#ppCompareCards article').nth(1)
        await expect(option_a.locator('.pp-compare-value')).to_have_text('20 min')
        await expect(option_a).to_contain_text('Special Ticketed Event')
        await expect(option_b.locator('.pp-compare-value')).to_have_text('35 min')
        await expect(page.locator('#ppCompareAdvice')).to_have_text('Choose all past or all future dates.')
        await insights.focus()
        await page.keyboard.press('Enter')
        await expect(page.locator('.pp-insight-copy')).to_contain_text('all past or all future dates')
        assert requests['insights'] == (2 if width == 390 else 1)
        await page.keyboard.press('Enter')
        await expect(page.locator('#ppCompareAdvice')).to_have_class('pp-compare-advice pp-compare-advice-warning')
        await expect(page.get_by_text('Recorded dates used')).to_have_count(0)
        await expect(page.get_by_text('How the comparison works')).to_have_count(0)
        assert requests['history-calendar?month=2026-12'] == before_december, requests
        if width == 390:
            await page.emulate_media(reduced_motion='no-preference')
            await page.evaluate('ParkPulseMotion.setEnabled(true)')
            await page.locator('#ppCompareRideList').evaluate("""list => {
              window.rideTargets = [];
              const observer = new MutationObserver(() => {
                const active = list.closest('#ppParkCompare').getAnimations({subtree: true});
                for (const animation of active) {
                  if (animation.id === 'pp-compare-ride-change') {
                    const target = animation.effect.target;
                    window.rideTargets.push(target.dataset.removeRide || target.className);
                  }
                }
              });
              observer.observe(list, {childList: true});
            }""")
        picker = page.locator('#ppCompareRide')
        await expect(page.get_by_role('button', name='Add ride')).to_have_count(0)
        ride_feedback = page.locator('#ppCompareRideFeedback')
        await option_a.evaluate("(card) => { card.dataset.probe = 'original'; }")
        await picker.focus()
        await picker.select_option('2')
        await expect(picker).to_have_value('')
        await expect(ride_feedback).to_have_text('Spaceship Earth added to priority rides.')
        await expect(picker).to_be_focused()
        await expect(page.locator('#ppCompareRideTable')).to_contain_text('Spaceship Earth')
        await expect(page.locator('#ppCompareRideTable')).not_to_contain_text('Different park')
        await expect(option_a).to_have_attribute('data-probe', 'original')
        await expect(page.locator('#ppCompareResults')).to_be_visible()
        remove_ride = page.get_by_role('button', name='Remove Spaceship Earth')
        if width == 390:
            assert await page.evaluate("rideTargets.includes('2') && rideTargets.includes('pp-compare-ride-output pp-compare-ride-resizing')")
        else:
            assert await page.locator('.pp-compare-ride-select').evaluate('node => node.getAnimations().length === 0'), await page.locator('.pp-compare-ride-select').evaluate("node => ({animations: node.getAnimations().map(a => ({id:a.id, name:a.animationName, transition:a.transitionProperty})), motion:ParkPulseMotion.enabled, reduced:matchMedia('(prefers-reduced-motion: reduce)').matches})")
        await remove_ride.focus()
        await page.keyboard.press('Enter')
        await expect(ride_feedback).to_have_text('Spaceship Earth removed from priority rides.')
        await expect(picker).to_be_focused()
        await expect(page.locator('#ppCompareRideResults')).to_be_visible()
        await expect(page.locator('.pp-park-times tbody tr')).to_have_count(2)
        assert await page.evaluate('''() => {
          const period = (value, i, hours) => {
            const node = document.createElement('div');
            node.innerHTML = PPUI.parkWaitPeriod(value, i, hours);
            return [...node.childNodes].map(n => n.textContent);
          };
          return [period(15.9, 0, 5), period(24, 1, 5), period(20, 2, 5),
                  period(25, 2, 4), period(12, 2, 7), period(null, 2, 0)];
        }''') == [['16 min', 'Before 11 am'], ['24 min', '11 am–5 pm'], ['20 min', '5–10 pm'],
                  ['25 min', '5–9 pm'], ['12 min', '5 pm–12 am'], ['—']]
        await expect(page.locator('#ppCompareRideTitle')).to_have_text('Park waits')
        await expect(page.locator('#ppHopToggle')).to_be_visible()
        await expect(option_a).to_have_attribute('data-probe', 'original')
        if width == 390:
            await page.emulate_media(reduced_motion='reduce')
        await page.go_back()
        await expect(page.locator('#ppCompareRideTable')).to_contain_text('Spaceship Earth')
        await expect(option_a).to_have_attribute('data-probe', 'original')
        await swap.click()
        await expect(page.locator('#ppCompareDayA')).to_have_value('2026-12-15')
        await expect(page.locator('#ppCompareDayB')).to_have_value('2026-12-01')
        await expect(page.locator('#ppCompareRideTable')).to_contain_text('Spaceship Earth')
        await swap.click()
        await expect(page.locator('#ppCompareDayA')).to_have_value('2026-12-01')
        await expect(page.locator('#ppCompareRideTable')).to_contain_text('Spaceship Earth')
        colors = await page.locator('#ppCompareRideTable').evaluate('''table => [
          getComputedStyle(table.querySelector('thead th')).color,
          getComputedStyle(table.querySelector('tbody th')).color,
        ]''')
        assert colors[0] != colors[1], colors
        share = page.get_by_role('button', name='Share', exact=True)
        await page.evaluate("""() => {
          Object.defineProperty(navigator, 'share', {
            configurable: true, value: async data => { window.sharedURL = data.url; }
          });
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true, value: { writeText: async url => { window.copiedURL = url; } }
          });
        }""")
        await share.click()
        assert await page.evaluate('window.sharedURL') == page.url
        await page.evaluate("""Object.defineProperty(navigator, 'share', {
          configurable: true, value: async () => { throw new DOMException('Canceled', 'AbortError'); }
        })""")
        await share.click()
        assert await page.evaluate('window.copiedURL') is None
        await page.evaluate("Object.defineProperty(navigator, 'share', { configurable: true, value: undefined })")
        await share.click()
        assert await page.evaluate('window.copiedURL') == page.url
        await page.evaluate("""Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: { writeText: async () => { throw Error('Clipboard unavailable'); } }
        })""")
        await page.get_by_role('button', name='Share', exact=True).click()
        await expect(page.get_by_label('Comparison link')).to_be_visible()
        share_url = await page.get_by_label('Comparison link').input_value()
        assert share_url == page.url and 'ride=2' in share_url
        await dock.get_by_role('link', name='Pulse', exact=True).click()
        await expect(swap).to_be_hidden()
        await expect(help_button).to_be_hidden()
        await dock.get_by_role('link', name='Compare', exact=True).click()
        await expect(page.locator('#ppCompareRideTable')).to_contain_text('Spaceship Earth')
        assert page.url == share_url
        await page.locator('#ppCompareDayA').fill('2026-12-02')
        await remove_ride.click()
        await expect(ride_feedback).to_have_text('Spaceship Earth removed from priority rides.')
        await expect(page).to_have_url(share_url)
        await expect(page.locator('#ppCompareResults')).to_be_hidden()
        await picker.select_option('2')
        await expect(ride_feedback).to_have_text('Spaceship Earth added to priority rides.')
        await expect(page).to_have_url(share_url)
        await expect(page.locator('#ppCompareDayA')).to_have_value('2026-12-02')
        await expect(page.get_by_role('button', name='Share', exact=True)).to_be_disabled()
        await page.get_by_role('button', name='Compare options').click()
        await expect(page.locator('#ppCompareRideTable')).to_contain_text('Spaceship Earth')
        await expect(option_a.locator('.pp-compare-value')).to_have_text('No recorded waits')

        before_reset = await page.evaluate('history.length')
        await page.get_by_role('button', name='Reset', exact=True).focus()
        await page.keyboard.press('Space')
        await expect(page).to_have_url(classic + '#/compare')
        assert await page.evaluate('history.length') == before_reset
        await expect(page.locator('#ppCompareStatus')).to_have_text('Comparison reset.')
        await expect(page.locator('#ppCompareDayA')).to_have_value('2026-12-09')
        await expect(page.locator('#ppCompareDayB')).to_have_value('2026-12-10')
        for option in ('A', 'B'):
            await expect(page.locator(f'[data-compare-parks="{option}"]').get_by_role('radio', name='Magic Kingdom')).to_be_checked()
        await expect(page.locator('#ppCompareResults')).to_be_hidden()
        await expect(page.locator('#ppCompareRideList li')).to_have_count(0)
        await expect(page.get_by_role('button', name='Share', exact=True)).to_be_disabled()
        await dock.get_by_role('link', name='Pulse', exact=True).click()
        await dock.get_by_role('link', name='Compare', exact=True).click()
        await expect(page).to_have_url(classic + '#/compare')

        live_offline = True
        recipient = await context.new_page()
        await recipient.clock.set_fixed_time(NOW)
        await recipient.route('**/*', route_request)
        await recipient.goto(share_url, wait_until='domcontentloaded')
        await expect(recipient.locator('#ppCompareDayA')).to_have_value('2026-12-01')
        await expect(recipient.locator('[data-compare-parks="B"]').get_by_role('radio', name='EPCOT')).to_be_checked()
        await expect(recipient.locator('#ppCompareRideTable')).to_contain_text('Spaceship Earth')
        await expect(recipient.locator('#ppCompareCards article').nth(1)).to_contain_text('35 min')
        for _ in range(2):
            await recipient.locator('#ppAddOption').click()
        await expect(recipient.locator('#ppAddOption')).to_be_hidden()
        await recipient.locator('#ppCompareForm button[type=submit]').click()
        await expect(recipient.locator('#ppCompareCards article')).to_have_count(4)
        assert 'c=hollywood_studios' in recipient.url and 'd=animal_kingdom' in recipient.url
        await recipient.reload(wait_until='domcontentloaded')
        await expect(recipient.locator('#ppCompareCards article')).to_have_count(4)
        await expect(recipient.locator('#ppCompareRideTable')).to_contain_text('Spaceship Earth')
        await expect(recipient.locator('#ppCompareRideTable table')).to_have_count(1)
        await expect(recipient.locator('#ppCompareRideTable tbody')).to_have_count(4)
        hopper = recipient.get_by_role('switch', name='Park Hopper')
        await expect(hopper).to_have_attribute('aria-checked', 'false')
        await hopper.click()
        await expect(recipient.locator('#ppHopOutput')).to_contain_text('at least one priority ride')
        pair = recipient.locator('#ppHopPair')
        await pair.select_option('epcot,animal_kingdom')
        await recipient.locator('#ppCompareRide').select_option('1')
        await expect(recipient.locator('[data-remove-ride="1"]')).to_have_count(1)
        await expect(pair).to_have_value('epcot,animal_kingdom')
        await recipient.locator('[data-remove-ride="1"]').click()
        await expect(recipient.locator('[data-remove-ride="1"]')).to_have_count(0)
        await expect(pair).to_have_value('epcot,animal_kingdom')
        await hopper.click()
        await expect(recipient.locator('#ppHop')).to_have_attribute('inert', '')
        table = recipient.locator('#ppCompareRideTable')
        await expect(table.locator('thead th').last).to_have_text('Average wait')
        await expect(table.locator('[scope=rowgroup]')).not_to_contain_text(['min avg'] * 4)
        ride = table.get_by_role('button', name='Spaceship Earth')
        assert await ride.evaluate("""button => {
          const style = getComputedStyle(button);
          return style.display === 'grid' && style.alignItems === 'center' &&
            style.gridTemplateColumns.endsWith(' 12px') && button.scrollWidth <= button.clientWidth;
        }""")
        await ride.click()
        await expect(table.locator('.pp-periods')).to_contain_text('Morning')
        await expect(table.locator('.pp-periods')).to_contain_text('Midday')
        await expect(table.locator('.pp-periods')).to_contain_text('Evening')
        await ride.press('Enter')
        await expect(table.locator('.pp-time-detail')).to_have_count(0)
        bc = recipient.get_by_role('button', name='Swap Option B and Option C')
        cd = recipient.get_by_role('button', name='Swap Option C and Option D')
        await expect(cd).to_be_visible()
        if width <= 530:
            await bc.click()
            await expect(recipient.locator('[data-compare-park-name="C"]')).to_have_text('EPCOT')
            await bc.click()
        else:
            await expect(bc).to_be_hidden()
        await cd.click()
        await expect(recipient.locator('[data-compare-park-name="C"]')).to_have_text('Animal Kingdom')
        await recipient.get_by_role('button', name='Remove Option C').click()
        await expect(recipient.locator('#ppCompareCards article')).to_have_count(3)
        await expect(recipient.locator('[data-compare-park-name="C"]')).to_have_text('Hollywood Studios')
        await expect(cd).to_be_hidden()
        await recipient.get_by_role('button', name='Remove Option C').click()
        await expect(recipient.locator('#ppCompareCards article')).to_have_count(2)
        await expect(bc).to_be_hidden()
        await recipient.goto(share_url + '&ride=999999')
        await expect(recipient.locator('[data-remove-ride="999999"]')).to_have_count(1)
        await hopper.click()
        await expect(recipient.locator('#ppHopOutput')).to_contain_text('selected ride is unavailable')
        await expect(recipient.locator('.pp-hop-stop')).to_have_count(0)
        await recipient.goto(ORIGIN + '/#/compare?a=bogus&ad=2026-12-01')
        await expect(recipient.locator('#ppCompareStatus')).to_contain_text('invalid park or date')
        await recipient.goto(ORIGIN + '/?layout=compact#/compare', wait_until='domcontentloaded')
        tiles = recipient.locator('.pp-day-tile')
        await expect(tiles).to_have_count(2)
        await expect(recipient.get_by_role('button', name='Share', exact=True)).to_be_visible()
        # A direct visit with the live feed offline can pick favorites from cached history.
        early_picker = recipient.locator('#ppCompareRide')
        await expect(early_picker).to_be_enabled()
        await early_picker.select_option('2')
        await expect(recipient.locator('#ppCompareRideList')).to_contain_text('Spaceship Earth')
        await expect(recipient.locator('#ppCompareResults')).to_be_hidden()
        assert recipient.url.endswith('#/compare')
        editor = recipient.locator('#ppDayEditor')
        await tiles.first.click()
        await editor.locator('input[type=date]').fill('2026-12-01')
        await editor.get_by_role('button', name='Done').click()
        await expect(tiles.first).to_contain_text('Dec 1')
        await expect(tiles.first).to_have_attribute('aria-expanded', 'false')
        # Leave an unsubmitted date and favorite on the form while visiting another tab.
        await recipient.locator('#ppNavigation [data-tab=more]').click()
        await expect(tiles.first).to_be_hidden()
        await recipient.locator('#ppNavigation [data-tab=compare]').click()
        await expect(tiles.first).to_be_visible()
        await expect(tiles.first).to_contain_text('Dec 1')
        await expect(recipient.locator('#ppCompareRideList')).to_contain_text('Spaceship Earth')
        await expect(recipient.locator('#ppCompareResults')).to_be_hidden()
        for index in (2, 3):
            await recipient.locator('#ppAddOption').click()
            await expect(tiles.nth(index)).to_have_attribute('aria-expanded', 'true')
            await editor.get_by_role('button', name='Done').click()
        await recipient.wait_for_timeout(300)
        positions = await tiles.evaluate_all('(nodes) => nodes.map(n => n.getBoundingClientRect().toJSON())')
        assert positions[0]['top'] == positions[1]['top'] < positions[2]['top'] == positions[3]['top']
        assert positions[0]['left'] == positions[2]['left'] < positions[1]['left'] == positions[3]['left']
        await recipient.get_by_role('button', name='Remove Option C').click()
        await expect(tiles).to_have_count(3)
        await expect(tiles.last).to_contain_text('Animal Kingdom')
        await recipient.locator('#ppCompareForm button[type=submit]').click()
        await expect(recipient.locator('#ppCompareRideTable')).to_contain_text('Spaceship Earth')
        assert 'ride=2' in recipient.url
        # Shared dates, cross-month coverage, and round-tripping the heatmap.
        await recipient.goto(ORIGIN + '/#/compare', wait_until='domcontentloaded')
        chosen = recipient.locator('.pp-park-choices [aria-pressed=true]')
        submit = recipient.locator('#ppCompareForm button[type=submit]')
        await expect(chosen).to_have_count(2)
        await submit.click()
        await expect(recipient.locator('#ppCompareCards article')).to_have_count(2)
        query = parse_qs(urlsplit(recipient.url).fragment.split('?')[1])
        assert query['ad'] == query['bd'] == ['2026-12-09']
        await recipient.locator('.pp-park-choices [data-park=epcot]').click()
        await expect(submit).to_be_disabled()
        await recipient.get_by_role('button', name='Multiple Days').click()
        await recipient.locator('#ppPlanStart').fill('2026-11-30')
        end = recipient.locator('#ppPlanEnd')
        await end.fill('2026-12-03')
        skip = recipient.locator('.pp-days [data-date="2026-12-02"]')
        await skip.click()
        await recipient.locator('#ppCompareRide').select_option('1')
        await submit.click()
        cells = recipient.locator('.pp-map-day button')
        await expect(cells).to_have_count(3)
        await recipient.locator('#ppOutlook #ppInsightsToggle').click()
        await expect(recipient.locator('.pp-insight-copy')).to_contain_text('enough history')
        assert requests['planner'] == 0
        await expect(cells.first).to_have_text('—')
        await expect(cells.nth(1)).to_have_text('20 min')
        await cells.nth(1).click()
        detail = recipient.locator('.pp-cell-info')
        await expect(detail.locator('#ppHopToggle')).to_have_count(0)
        for text in ('Recorded · 20 min', 'Special Ticketed Event', 'Space Mountain'):
            await expect(detail).to_contain_text(text)
        await recipient.reload(wait_until='domcontentloaded')
        await expect(cells).to_have_count(3)
        await expect(skip).to_have_attribute('aria-pressed', 'false')
        await expect(chosen).to_have_count(1)
        await expect(recipient.locator('#ppCompareRideList')).to_contain_text('Space Mountain')
        for park in ['epcot', 'hollywood_studios', 'animal_kingdom']:
            await recipient.locator(f'.pp-park-choices [data-park={park}]').click()
        await end.fill('2026-12-14')
        await expect(submit).to_be_disabled()
        await end.fill('2026-12-13')
        await submit.click()
        await expect(cells).to_have_count(56)
        await expect(cells.last).to_have_text('—')
        await cells.nth(4).click()
        trip = recipient.url
        inline = detail.locator('.pp-detail-top #ppHopToggle')
        assert await inline.evaluate('''toggle => {
          const top = toggle.closest('.pp-detail-top');
          const close = top.querySelector('button[aria-label="Close day details"]').getBoundingClientRect();
          const park = top.querySelector('.pp-day-park').getBoundingClientRect();
          const button = toggle.getBoundingClientRect();
          return park.right <= button.left && button.right <= close.left &&
            Math.abs(button.top - close.top) < 2 && top.scrollWidth <= top.clientWidth + 1;
        }''')
        await inline.click()
        await expect(inline).to_have_attribute('aria-checked', 'true')
        await expect(detail.locator('#ppHopDay')).to_have_value('2026-12-01')
        await expect(detail.locator('#ppHopPair option')).to_have_count(3)
        await detail.locator('#ppHopPair').select_option('magic_kingdom,animal_kingdom')
        await detail.locator('#ppHopFinish').select_option('1')
        await expect(detail.locator('#ppHopOutput')).to_contain_text('Too few readings')
        await inline.click()
        await expect(cells.nth(4)).to_have_attribute('aria-expanded', 'true')
        await cells.nth(9).click()
        await expect(inline).to_have_attribute('aria-checked', 'false')
        await expect(detail.locator('#ppHopDay')).to_have_value('2026-12-02')
        await expect(detail.locator('#ppHopPair')).to_have_value('epcot,magic_kingdom')
        await expect(recipient.locator('#ppPlanStart')).to_have_value('2026-11-30')
        await expect(recipient.locator('#ppCompareRideList')).to_contain_text('Space Mountain')
        assert recipient.url == trip
        if width == 390:
            # Same day, different parks. Lower minutes at AK, bigger relative drop at EPCOT.
            async def trip_month(route):
                month = parse_qs(urlsplit(route.request.url).query)['month'][0]
                data = month_fixture(month)
                for park, usual, waits, count in [('animal_kingdom', 20, [18, 19], 6), ('epcot', 40, [26, 40], 12)]:
                    days = {f'2026-11-{n:02}': {'avg_wait': usual, 'ride_count': count} for n in range(1, 31)}
                    if month == '2026-12':
                        days = {f'2026-12-0{n}': {'avg_wait': wait, 'ride_count': count}
                                for n, wait in enumerate(waits, 1)}
                    data['parks'][park] = {'days': days if month >= '2026-11' else {}}
                await route.fulfill(json=data, headers={'Access-Control-Allow-Origin': '*'})
            await recipient.route('**/history-calendar?*', trip_month)
            await recipient.goto(ORIGIN + '/?trip#/compare?parks=animal_kingdom,epcot&from=2026-12-01&to=2026-12-02')
            stops = recipient.locator('.pp-trip button')
            await expect(stops).to_have_count(2)
            await expect(stops.first).to_contain_text('EPCOT')
            await expect(stops.last).to_contain_text('6 rides tracked')
            await expect(recipient.locator('.pp-stop')).to_have_count(2)
            await recipient.locator('#ppOutlook #ppInsightsToggle').click()
            await expect(recipient.locator('.pp-insight-copy')).to_contain_text('EPCOT')
            await expect(recipient.locator('.pp-insight-copy')).not_to_contain_text('Wrong date')
            assert requests['planner'] == 1
            await stops.first.click()
            await expect(detail).to_contain_text('35% below usual')
            await inline.click()
            await recipient.locator('#ppInsightsToggle').click()
            await expect(inline).to_have_attribute('aria-checked', 'true')
            await expect(detail.locator('#ppHopPair')).to_be_hidden()
            await expect(detail.locator('#ppHopDay')).to_have_value('2026-12-01')
            await recipient.goto(ORIGIN + '/?trip#/compare?a=animal_kingdom&ad=2026-12-01&b=epcot&bd=2026-12-01')
            await expect(recipient.locator('#ppCompareRideResults #ppHopToggle')).to_be_visible()
            await expect(recipient.locator('#ppCompareAdvice')).to_contain_text('EPCOT')
            await recipient.locator('#ppCompareResults #ppInsightsToggle').click()
            await expect(recipient.locator('.pp-insight-copy')).to_contain_text('EPCOT looks best')
            await expect(recipient.locator('.pp-insight-copy')).to_contain_text('Animal Kingdom')
            assert requests['planner'] == 2
        await recipient.close()
        live_offline = False
        assert not errors, errors

        navigation_failed = True
        await page.goto(ORIGIN + '/?startup-retry', wait_until='domcontentloaded')
        await expect(page.locator('#ppStartupMessage')).to_have_text('The dashboard could not start.')
        await expect(page.locator('#weatherPanel')).to_be_hidden()
        navigation_failed = False
        await page.get_by_role('button', name='Reload Park Pulse').click()
        await expect(page.locator('#ppNavigation')).to_be_visible()
        await expect(page.locator('#ppStartup')).to_have_count(0)
        await verify_trends_switch_width(context, route_request)
        if width in (390, 1280):
            await verify_park_carousel(browser, route_request, width, height, theme)
        await verify_dock_selection(context, route_request)
        if width in (390, 1280):
            await verify_compare_popular(context, route_request)
            await verify_partial_favorites(context, route_request)
            await verify_insight_refresh(context, route_request)
            await verify_live_refresh(context, route_request)
            await verify_trend_insights(context, route_request)
            await verify_park_wait_sweep(context, route_request)
            await verify_ride_timeline(context, route_request)
            await verify_gold_ripple(context, route_request)
        if width == 390:
            await verify_tilt(browser, route_request)
            await verify_appearance_modes(browser, route_request)
            await verify_park_motion(browser, route_request)
        print(f'PASS {width}×{height} {theme}')
    finally:
        release_navigation.set()
        release_live.set()
        release_summary.set()
        await context.close()


async def verify_park_carousel(browser, route_request, width, height, theme):
    context = await browser.new_context(viewport={'width':width,'height':height},
        color_scheme=theme, has_touch=True, is_mobile=width < 500,
        timezone_id='America/New_York', reduced_motion='no-preference')
    page = await context.new_page()
    await page.clock.set_fixed_time(NOW)
    await page.route('**/*', route_request)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))

    async def live(route):
        data=live_fixture()
        for i, (key, name) in enumerate([('hollywood_studios', 'Hollywood Studios'),('animal_kingdom','Animal Kingdom')], 3):
            data['parks'][key] = dict(data['parks']['magic_kingdom'], name=name,
                rides=[dict(id=i, name=name+' Ride',land='Fixture',is_open=True,wait_time=25,last_updated=STAMP)])
        for park in data['parks'].values():
            park['rides'] += [dict(id=1000+i, name='Fixture ride '+str(i),land='Fixture',is_open=True,wait_time=20,last_updated=STAMP) for i in range(22)]
        await route.fulfill(json=data,headers={'Access-Control-Allow-Origin':'*'})
    await page.route('**/api/live-wait-times', live)
    try:
        await page.goto(ORIGIN+'/#/park/epcot/trends')
        await page.evaluate('ParkPulseMotion.setEnabled(true)')
        deck=page.locator('[data-pp-pane="trends"] .pp-park-carousel')
        strip=deck.locator('.pp-park-carousel-strip')
        prev=deck.locator('.pp-park-peek-prev')
        nxt=deck.locator('.pp-park-peek-next')
        await expect(deck).to_have_class(re.compile('pp-park-carousel-active'))
        await expect(prev).to_have_attribute('aria-label','View Magic Kingdom')
        await expect(nxt).to_have_attribute('aria-label','View Hollywood Studios')
        # Both side stacks mirror the exact native panel geometry and surface.
        await expect(prev.locator('.pp-park-peek-card')).to_have_count(2)
        await expect(nxt.locator('.pp-park-peek-card')).to_have_count(2)
        await expect(prev.locator('.pp-peek-chart svg')).to_have_count(1)
        await expect(prev.locator('.pp-peek-curve.typical')).to_have_count(1)
        await expect(nxt.locator('.pp-peek-queue-row').first).to_contain_text('Hollywood Studios Ride')
        assert await deck.evaluate("""el => {
          const live=[...el.querySelectorAll('.pp-park-carousel-track > .panel')].filter(p=>!p.hidden);
          const cards=[...el.querySelectorAll('.pp-park-peek-prev .pp-park-peek-card')];
          return cards.length===live.length && cards.every((c,i)=>{
            const a=c.getBoundingClientRect(), b=live[i].getBoundingClientRect();
            const x=getComputedStyle(c), y=getComputedStyle(live[i]);
            return Math.abs(a.top-b.top)<.6 && Math.abs(a.height-b.height)<.6 &&
              x.backgroundImage===y.backgroundImage && x.borderRadius===y.borderRadius;
          });
        }""")
        # Peeks must be visibly clipped, never widen the page or cover content.
        assert await deck.evaluate("""el => {
          const r=el.getBoundingClientRect(), a=el.querySelector('.pp-park-peek-prev').getBoundingClientRect(),
            b=el.querySelector('.pp-park-peek-next').getBoundingClientRect();
          return r.left-a.left>0 && a.right-r.left>=5 &&
            b.left<r.right && b.right>r.right && document.documentElement.scrollWidth <= innerWidth+1;
        }""")
        cdp=await context.new_cdp_session(page)
        async def drag(x,y,dx,dy=0, release=True):
            await cdp.send('Input.dispatchTouchEvent', {'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
            for i in range(1,7):
                await cdp.send('Input.dispatchTouchEvent', {'type':'touchMove','touchPoints':[{'x':x+dx*i/6,'y':y+dy*i/6}]})
                await asyncio.sleep(.025)
            if release: await cdp.send('Input.dispatchTouchEvent', {'type':'touchEnd','touchPoints':[]})
        # Finger movement in the middle of a graph should move the park card,
        # while a tap still belongs to the graph's normal interaction.
        chart=page.locator('#trendChart')
        await expect(chart).to_be_visible()
        rect=await chart.bounding_box()
        await drag(rect['x']+rect['width']*.72,rect['y']+rect['height']*.5,-min(145,rect['width']*.55),release=False)
        assert await strip.evaluate("el=>new DOMMatrixReadOnly(getComputedStyle(el).transform).m41 < -30")
        await cdp.send('Input.dispatchTouchEvent', {'type':'touchEnd','touchPoints':[]})
        await expect(page.locator('#ppHeaderParks [data-park-key="hollywood_studios"]')).to_have_attribute('aria-pressed','true')
        await expect(deck.locator('.pp-park-carousel-ghost')).to_have_count(0)
        rect=await chart.bounding_box()
        await drag(rect['x']+rect['width']*.28,rect['y']+rect['height']*.5,min(145,rect['width']*.55))
        await expect(page.locator('#ppHeaderParks [data-park-key="epcot"]')).to_have_attribute('aria-pressed','true')
        await expect(deck.locator('.pp-park-carousel-ghost')).to_have_count(0)

        # A wide heatmap can still scroll its own columns, then switches
        # parks when the user swipes outward from the end of the table.
        hm=page.locator('#heatmapScrollRegion')
        await hm.scroll_into_view_if_needed()
        if await hm.evaluate('el=>el.scrollWidth-el.clientWidth>80'):
            await hm.evaluate('el=>el.scrollLeft=0')
            r=await hm.bounding_box()
            y=min(height-140,max(100,r['y']+35))
            await drag(r['x']+r['width']*.75,y,-min(110,r['width']*.45))
            await page.wait_for_function("document.getElementById('heatmapScrollRegion').scrollLeft>10")
            await expect(page.locator('#ppHeaderParks [data-park-key="epcot"]')).to_have_attribute('aria-pressed','true')
            await hm.evaluate('el=>el.scrollLeft=el.scrollWidth-el.clientWidth')
            await drag(r['x']+r['width']*.75,y,-min(140,r['width']*.55))
            await expect(page.locator('#ppHeaderParks [data-park-key="hollywood_studios"]')).to_have_attribute('aria-pressed','true')
            await expect(deck.locator('.pp-park-carousel-ghost')).to_have_count(0)
            await page.evaluate('window.scrollTo(0,0)')
            await page.locator('#ppHeaderParks [data-park-key="epcot"]').click()
            await expect(page.locator('#ppHeaderParks [data-park-key="epcot"]')).to_have_attribute('aria-pressed','true')
            await expect(deck.locator('.pp-park-carousel-ghost')).to_have_count(0)
        await page.evaluate('window.scrollTo(0,0)')

        # Drag on card header, then release; the live card follows the finger.
        header=deck.locator('.panel-header').first
        rect=await header.bounding_box()
        await drag(rect['x']+rect['width']*.7,rect['y']+rect['height']*.5,-min(145,rect['width']*.55),release=False)
        assert await strip.evaluate("el=>new DOMMatrixReadOnly(getComputedStyle(el).transform).m41 < -30")
        await cdp.send('Input.dispatchTouchEvent', {'type':'touchEnd','touchPoints':[]})
        await expect(page.locator('#ppHeaderParks [data-park-key="hollywood_studios"]')).to_have_attribute('aria-pressed','true')
        assert page.url.endswith('/hollywood_studios/trends')
        await expect(deck.locator('.pp-park-carousel-ghost')).to_have_count(0)
        await expect(nxt).to_have_attribute('aria-label','View Animal Kingdom')
        # Click only the visible sliver.
        r=await deck.bounding_box()
        await page.touchscreen.tap(r['x']+r['width']-3,r['y']+40)
        await expect(page.locator('#ppHeaderParks [data-park-key="animal_kingdom"]')).to_have_attribute('aria-pressed','true')
        await expect(nxt).to_be_hidden()
        await expect(deck.locator('.pp-park-carousel-ghost')).to_have_count(0)
        await page.get_by_role('link',name='History',exact=True).click()
        await expect(page.get_by_role('link',name='History',exact=True)).to_have_attribute('aria-current','page')
        await page.wait_for_function("!document.documentElement.classList.contains('pp-trends-transition')")
        r=await deck.bounding_box()
        await page.mouse.click(r['x']+3,r['y']+40)
        await expect(page.locator('#ppHeaderParks [data-park-key="hollywood_studios"]')).to_have_attribute('aria-pressed','true')
        assert page.url.endswith('/hollywood_studios/history')
        await expect(deck.locator('.pp-park-carousel-ghost')).to_have_count(0)
        await expect(prev.locator('.pp-park-peek-card[data-role=calendar] .pp-peek-day[data-recorded]')).to_have_count(1)
        await expect(prev.locator('.pp-park-peek-card[data-role=calendar] .pp-peek-day[data-recorded]')).to_contain_text('30m')
        await page.locator('#ppNavigation [data-tab="attractions"]').click()
        ad=page.locator('[data-pp-pane="attractions"] .pp-park-carousel')
        await expect(ad).to_have_class(re.compile('pp-park-carousel-active'))
        await expect(ad.locator('.pp-park-peek-prev .pp-peek-queue-row').first).to_contain_text('Spaceship Earth')
        await expect(page.locator('#ppNavigationContent')).not_to_have_class(re.compile('pp-panes-sliding'))
        icon=page.locator('#ppQueueParkIcon')
        search=page.locator('#rideSearch')
        favorites=page.locator('#ppQueueFavoritesFilter')
        await expect(icon).to_be_visible()
        await expect(icon).to_have_attribute('src', re.compile('HSEmoji'))
        assert await icon.evaluate("""el => {
          const a=el.getBoundingClientRect(), b=document.getElementById('rideSearch').getBoundingClientRect(),
            c=document.getElementById('ppQueueFavoritesFilter').getBoundingClientRect();
          return a.width>=24 && a.right<=b.left && b.right<=c.left &&
            Math.abs((a.top+a.bottom-b.top-b.bottom)/2)<2 && b.width>=75;
        }""")
        # A button is still tappable, but can also be the starting point
        # for a horizontal swipe. Do not toggle the filter as a side effect.
        rect=await favorites.bounding_box()
        await drag(rect['x']+rect['width']*.5,rect['y']+rect['height']*.5,-125)
        await expect(icon).to_have_attribute('src', re.compile('AKEmoji'))
        await expect(ad.locator('.pp-park-carousel-ghost')).to_have_count(0)
        await expect(favorites).to_have_attribute('aria-pressed','false')
        await page.locator('#ppHeaderParks [data-park-key="hollywood_studios"]').click()
        await expect(icon).to_have_attribute('src', re.compile('HSEmoji'))
        await page.evaluate('window.scrollTo(0,550)')
        old=await page.evaluate('scrollY')
        assert old>100
        table=page.locator('#ridesPanel .table-container')
        await table.evaluate('el=>el.scrollTop=0')
        box=await table.bounding_box()
        y=min(height-170,max(120,box['y']+115))
        # Vertical gestures within the nested list still scroll the list.
        await drag(box['x']+35,y,0,-min(95,y-50))
        await page.wait_for_function("document.querySelector('#ridesPanel .table-container').scrollTop>10")
        await expect(page.locator('#ppHeaderParks [data-park-key="hollywood_studios"]')).to_have_attribute('aria-pressed','true')
        old=await page.evaluate('scrollY')
        # Switch parks by swiping directly across a ride row, not its padding.
        box=await table.bounding_box()
        y=min(height-150,max(100,box['y']+85))
        await drag(box['x']+35,y,130)
        await expect(page.locator('#ppHeaderParks [data-park-key="epcot"]')).to_have_attribute('aria-pressed','true')
        await expect(ad.locator('.pp-park-carousel-ghost')).to_have_count(0)
        await expect(icon).to_have_attribute('src', re.compile('EPCOTEmoji'))
        new, max_scroll = await page.evaluate('[scrollY, Math.max(0,document.documentElement.scrollHeight-innerHeight)]')
        assert abs(new-min(old,max_scroll))<3, (old,new,max_scroll)
        assert page.url.endswith('/epcot/attractions')
        # Genuine tap on a ride must still open the normal detail modal.
        await table.evaluate('el=>el.scrollTop=0')
        # Target a genuinely visible ride cell, not a row hidden behind
        # the sticky table heading or the bottom dock.
        hit=await table.evaluate("""el=>{
          const r=el.getBoundingClientRect(), x=r.left+35;
          for(let y=Math.max(70,r.top+45);y<Math.min(innerHeight-120,r.bottom-5);y+=8) {
            const match=document.elementFromPoint(x,y)?.closest('.ride-row');
            if(match&&el.contains(match)) return [x,y];
          }
          return null;
        }""")
        assert hit, 'No reachable ride row'
        await page.touchscreen.tap(*hit)
        await expect(page.locator('#rideModalOverlay')).to_have_class(re.compile('active'))
        await page.keyboard.press('Escape')
        await expect(page.locator('#rideModalOverlay')).not_to_have_class(re.compile('active'))
        await page.emulate_media(reduced_motion='reduce')
        r=await ad.bounding_box()
        await page.mouse.click(r['x']+3, min(height-150, max(100,r['y']+40)))
        await expect(page.locator('#ppHeaderParks [data-park-key="magic_kingdom"]')).to_have_attribute('aria-pressed','true')
        await expect(ad.locator('.pp-park-peek-prev')).to_be_hidden()
        await expect(ad.locator('.pp-park-carousel-ghost')).to_have_count(0)
        r=await ad.locator('.pp-park-carousel-track').bounding_box()
        await drag(r['x']+8, min(height-150,max(150,r['y']+90)), 95)
        await expect(page.locator('#ppHeaderParks [data-park-key="magic_kingdom"]')).to_have_attribute('aria-pressed','true')
        assert page.url.endswith('/magic_kingdom/attractions')
        # The current park is Magic Kingdom; the next park's card stays
        # visible even with the header scrolled off. Exercise clock changes
        # and report freshness without issuing a separate data request.
        adjacent=ad.locator('.pp-park-peek-next')
        await page.evaluate("""() => {
          parkData.parks.epcot.hours={day:'2026-12-08',open:'09:00',earlyEntry:'08:30',close:'21:00'};
          updateTimestamp();
        }""")
        from datetime import timedelta
        for hh,mm,notice,empty,stale in [
                (13,40,'Early Entry only (resort guests)',None,False),
                (18,0,None,None,False),
                (18,1,None,None,True),
                (2,25,'Park closed · final queues clearing',None,False),
                (3,20,None,'Closed for the day.',False)]:
            t=NOW.replace(hour=hh,minute=mm)+(timedelta(days=1) if hh<5 else timedelta())
            await page.clock.set_fixed_time(t)
            await page.evaluate("""stale => {
              parkData.updated_at=new Date(Date.now()-(stale?21*60000:0)).toISOString();
              updateTimestamp();
            }""",stale)
            status=adjacent.locator('.pp-peek-queue-notice')
            if notice: await expect(status).to_have_text(notice)
            else: await expect(status).to_have_count(0)
            if empty:
                await expect(adjacent.locator('.pp-peek-empty')).to_have_text(empty)
                await expect(adjacent.locator('.pp-peek-queue-row')).to_have_count(0)
            else:
                await expect(adjacent.locator('.pp-peek-queue-label')).to_have_text(
                    'Last reported standby waits' if stale else 'Posted standby waits')
        print('PASS adjacent queue access and freshness across clock changes')
        assert not errors, errors
        print(f'PASS park carousel touch, peek, header sync, ends, History, scroll and reduced motion {width} {theme}')
    finally:
        await context.close()


async def verify_trends_switch_width(context, route_request):
    page = await context.new_page()
    await page.clock.set_fixed_time(NOW)
    await page.route('**/*', route_request)
    try:
        await page.goto(ORIGIN + '/#/park/magic_kingdom/trends')
        switch = page.get_by_role('navigation', name='Trends views')
        await expect(switch).to_be_visible()
        for name in ('Today', 'History', 'Today'):
            link = switch.get_by_role('link', name=name)
            await link.click()
            await expect(link).to_have_attribute('aria-current', 'page')
            await page.wait_for_function("!document.documentElement.classList.contains('pp-trends-transition')")
            bounds = await switch.evaluate("""el => {
              const r = el.getBoundingClientRect();
              const cards = [...document.querySelectorAll('.pp-trends-content > .panel')]
                .filter(card => !card.hidden && card.getBoundingClientRect().width > 0);
              return {switch: [r.left, r.right],
                      cards: cards.map(card => {
                        const c = card.getBoundingClientRect();
                        return [c.left, c.right];
                      })};
            }""")
            assert bounds['cards'], bounds
            assert all(abs(card[0] - bounds['switch'][0]) < .75 and
                       abs(card[1] - bounds['switch'][1]) < .75
                       for card in bounds['cards']), bounds
        await page.locator('#ppNavigation [data-tab="attractions"]').click()
        icon=page.locator('#ppQueueParkIcon')
        await expect(icon).to_be_visible()
        await expect(icon).to_have_attribute('src',re.compile('MKEmoji'))
        assert await icon.evaluate("""el=>{
          const a=el.getBoundingClientRect(), b=document.getElementById('rideSearch').getBoundingClientRect(),
            c=document.getElementById('ppQueueFavoritesFilter').getBoundingClientRect();
          return a.width>=24 && a.right<=b.left && b.right<=c.left && b.width>=75 &&
            c.right<=innerWidth && document.documentElement.scrollWidth<=innerWidth+1;
        }""")
        print(f'PASS Today/History full-width alignment {page.viewport_size}')
        await expect(page.locator('.queue-mobile-sort, #queueMobileSort, #queueMobileDirection')).to_have_count(0)
        # Keep the search, Insights and table aligned, with no empty sort row.
        assert await page.locator('#ridesPanel').evaluate("""el => {
          const a=el.querySelector('.queue-search-controls').getBoundingClientRect(),
                b=el.querySelector('#ppAttractionInsights').getBoundingClientRect(),
                c=el.querySelector('.table-container').getBoundingClientRect();
          const eq=(x,y)=>Math.abs(x-y)<1;
          return eq(a.left,b.left)&&eq(b.left,c.left)&&eq(a.right,b.right)&&eq(b.right,c.right)
            &&eq(b.top-a.bottom,12)&&eq(c.top-b.bottom,12);
        }""")
        await page.evaluate("""() => {
          const park=parkData.parks[activeParkKey];
          park.rides.push(
            {id:10001,name:'Alpha Ride',land:'World Z',is_open:true,wait_time:40,last_updated:parkData.updated_at},
            {id:10002,name:'Zulu Ride',land:'World A',is_open:true,wait_time:5,last_updated:parkData.updated_at});
          renderDetails();
        }""")
        rows=page.locator('#ridesBody .ride-row strong')
        wait=page.locator('#thWait')
        name=page.locator('#thAttraction')
        await expect(wait).to_have_attribute('aria-sort','descending')
        await expect(rows).to_have_text(['Alpha Ride','Space Mountain','Zulu Ride'])
        await wait.click()
        await expect(wait).to_have_attribute('aria-sort','ascending')
        await expect(wait.locator('.sort-arrow')).to_have_text('▲')
        await expect(rows).to_have_text(['Zulu Ride','Space Mountain','Alpha Ride'])
        await name.click()
        await expect(name).to_have_attribute('aria-sort','ascending')
        await expect(wait).not_to_have_attribute('aria-sort',re.compile('.+'))
        await expect(rows).to_have_text(['Alpha Ride','Space Mountain','Zulu Ride'])
        await name.press('Enter')
        await expect(name).to_have_attribute('aria-sort','descending')
        await expect(rows).to_have_text(['Zulu Ride','Space Mountain','Alpha Ride'])
        if await page.locator('#thLand').is_visible():
            land=page.locator('#thLand')
            await land.click()
            await expect(land).to_have_attribute('aria-sort','ascending')
            await expect(rows).to_have_text(['Space Mountain','Zulu Ride','Alpha Ride'])
        await page.locator('#rideSearch').fill('World Z')
        await expect(rows).to_have_text(['Alpha Ride'])
        print(f'PASS streamlined queue layout, column sorts and land search {page.viewport_size}')
    finally:
        await page.close()


async def verify_dock_selection(context, route_request):
    page = await context.new_page()
    await page.clock.set_fixed_time(NOW)
    await page.route('**/*', route_request)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    try:
        await page.goto(ORIGIN + '/?dock-selection=1')
        dock = page.locator('#ppNavigation')
        indicator = dock.locator('.pp-dock-ind')
        # On Pulse, the existing orbit is the only selection indicator.
        await expect(indicator).to_have_css('opacity','0')
        await page.emulate_media(reduced_motion='no-preference')
        await page.evaluate('ParkPulseMotion.setEnabled(true)')
        await expect(dock.locator('.pp-dock-ripple')).to_have_css('animation-name','ppDockOrbit')
        # Record a synchronized intermediate frame before clicking, so
        # a short transition cannot finish before the test sees it.
        async def sample_transition(name, fraction=.5):
            await indicator.evaluate("""(el, fraction) => {
              window.dockTransitionSample = null;
              function sample(event) {
                if (event.propertyName !== 'transform' || event.target !== el) return;
                const anims = el.getAnimations().filter(a => a.transitionProperty);
                const move = anims.find(a => a.transitionProperty === 'transform');
                if (!move) return;
                el.removeEventListener('transitionrun', sample);
                const time = move.effect.getTiming().duration * fraction;
                for (const a of anims) { a.pause(); a.currentTime = time; }
                const r = el.getBoundingClientRect();
                const s = getComputedStyle(el);
                const target = document.querySelector('#ppNavigation a[aria-current="page"]');
                const dest = (target.classList.contains('pp-tab-center') ?
                  target.querySelector('.pp-tab-icon') : target).getBoundingClientRect();
                window.dockTransitionSample = {
                  opacity: Number(s.opacity), radius: parseFloat(s.borderTopLeftRadius),
                  x: r.x + r.width/2, y: r.y + r.height/2,
                  width: r.width, height: r.height,
                  targetX: dest.x + dest.width/2, targetY: dest.y + dest.height/2,
                  duration: move.effect.getTiming().duration,
                  ripple: getComputedStyle(document.querySelector('#ppNavigation .pp-dock-ripple')).animationName,
                  pulseReady: document.getElementById('ppNavigation').classList.contains('pp-pulse-ready')
                };
                for (const a of anims) a.play();
              }
              el.addEventListener('transitionrun', sample);
            }""", fraction)
            await dock.get_by_role('link',name=name,exact=True).click()
            await expect(dock.get_by_role('link',name=name,exact=True)).to_have_attribute('aria-current','page')
            await page.wait_for_function('window.dockTransitionSample !== null')
            return await page.evaluate('window.dockTransitionSample')

        ring_geometry = """() => {
          const nav = document.getElementById('ppNavigation');
          const a = nav.querySelector('.pp-tab-center .pp-tab-icon').getBoundingClientRect();
          const b = nav.querySelector('.pp-dock-ind').getBoundingClientRect();
          return Math.abs(a.x-2-b.x) < 1 && Math.abs(a.y-2-b.y) < 1 &&
            Math.abs(a.width+4-b.width) < 1 && Math.abs(a.height+4-b.height) < 1;
        }"""
        await page.wait_for_function(ring_geometry)
        async def center():
            return await indicator.evaluate("""el => {
              const r = el.getBoundingClientRect();
              return {x:r.x+r.width/2, y:r.y+r.height/2, radius:parseFloat(getComputedStyle(el).borderTopLeftRadius)};
            }""")
        async def check_morph(name, fraction=.5):
            start = await center()
            frame = await sample_transition(name, fraction)
            assert frame['duration'] == 340, frame
            assert min(start['x'],frame['targetX']) < frame['x'] < max(start['x'],frame['targetX']), (start,frame)
            assert min(start['y'],frame['targetY']) < frame['y'] < max(start['y'],frame['targetY']), (start,frame)
            assert min(18,start['radius'] if name != 'Pulse' else 32) < frame['radius'] < max(18,start['radius'] if name != 'Pulse' else 32), (start,frame)
            assert frame['opacity'] > .25, frame
            if name == 'Pulse' and ((frame['x']-frame['targetX'])**2 + (frame['y']-frame['targetY'])**2)**.5 > 6:
                assert not frame['pulseReady'] and frame['ripple']=='none', frame
            return frame

        await check_morph('Trends')
        await expect(indicator).to_have_class(re.compile(r'\bon\b'))
        await expect(indicator).to_have_css('opacity','1')
        # The single moving outline covers the entire ordinary active link;
        # no legacy underline or second Pulse ring is drawn.
        assert await indicator.evaluate("""el => {
          const s = getComputedStyle(el);
          const teal = getComputedStyle(document.documentElement).getPropertyValue('--teal').trim();
          const color = document.createElement('span');
          color.style.color = teal; el.append(color);
          const expected = getComputedStyle(color).color; color.remove();
          return parseFloat(s.borderTopWidth) >= 2 &&
            s.borderTopColor === expected && s.borderRightColor === expected &&
            parseFloat(s.borderRadius) >= 12 &&
            s.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
            getComputedStyle(el,'::after').content === 'none';
        }""")
        aligned = """() => {
          const nav = document.getElementById('ppNavigation');
          const a = nav.querySelector('a[aria-current="page"]').getBoundingClientRect();
          const b = nav.querySelector('.pp-dock-ind').getBoundingClientRect();
          return Math.abs(a.x-b.x) < 1 && Math.abs(a.y-b.y) < 1 &&
            Math.abs(a.width-b.width) < 1 && Math.abs(a.height-b.height) < 1;
        }"""
        await page.wait_for_function(aligned)
        await expect(dock.locator('.pp-dock-ripple')).to_have_css('animation-name','none')
        start = await center()
        motion = await sample_transition('Attractions')
        assert motion['duration'] == 340, motion
        assert min(start['x'],motion['targetX']) < motion['x'] < max(start['x'],motion['targetX']),motion
        await page.wait_for_function(aligned)
        # Approach from the left; leave to the right; approach from the right;
        # leave to the left. Both directions use the same 340ms glide as the
        # ordinary tabs and the arrival circle actually aligns to the logo.
        async def settle_pulse():
            await expect(indicator).to_have_css('opacity','0')
            await page.wait_for_function(ring_geometry)
            await expect(dock).to_have_class(re.compile(r'\bpp-pulse-ready\b'))
            await expect(dock.locator('.pp-dock-ripple')).to_have_css('animation-name','ppDockOrbit')
            await page.wait_for_function("""() => {
              const nav = document.getElementById('ppNavigation');
              const icon = nav.querySelector('.pp-tab-center .pp-tab-icon');
              const rim = getComputedStyle(icon,'::before');
              return Number(rim.opacity) === 1 &&
                Number(getComputedStyle(nav.querySelector('.pp-dock-ripple')).opacity) === 1 &&
                Math.abs(parseFloat(rim.width)-icon.offsetWidth-4) < 1 &&
                Math.abs(parseFloat(rim.height)-icon.offsetHeight-4) < 1;
            }""")

        await check_morph('Pulse')
        await settle_pulse()
        await check_morph('More')
        await expect(indicator).to_have_css('opacity','1')
        await page.wait_for_function(aligned)
        await check_morph('Pulse', .77)
        await settle_pulse()
        await check_morph('Trends')
        await page.wait_for_function(aligned)
        await expect(indicator).to_have_css('opacity','1')
        # Observe the *unmodified* handoff from each origin. The orbit and
        # the static teal ring must stay off until the outline actually reaches
        # the logo, even when the travel distance changes.
        previous_phase = None
        for origin in ['Attractions', 'Trends', 'Compare', 'More']:
            link = dock.get_by_role('link',name=origin,exact=True)
            await link.click()
            await expect(link).to_have_attribute('aria-current','page')
            await page.wait_for_function(aligned)
            await expect(indicator).to_have_css('opacity','1')
            # The alignment tolerance can be reached slightly before the
            # decorative shadow and radius transitions actually finish.
            await page.wait_for_function("""() => {
              const nav = document.getElementById('ppNavigation');
              const icon = nav.querySelector('.pp-tab-center .pp-tab-icon');
              return Number(getComputedStyle(icon,'::before').opacity)===0 &&
                [nav.querySelector('.pp-dock-ind'),icon]
                .every(el => el.getAnimations().every(a => a.playState !== 'running' && !a.pending));
            }""")
            await dock.evaluate("""nav => {
              window.pulseHandoff = null;
              const el = nav.querySelector('.pp-dock-ind');
              const icon = nav.querySelector('.pp-tab-center .pp-tab-icon');
              const wave = nav.querySelector('.pp-dock-ripple');
              const measure = () => {
                const a = el.getBoundingClientRect(), b = icon.getBoundingClientRect();
                return {
                  distance: Math.hypot(a.x+a.width/2-b.x-b.width/2,a.y+a.height/2-b.y-b.height/2),
                  widthGap: Math.abs(a.width-b.width-4), heightGap: Math.abs(a.height-b.height-4),
                  radius: parseFloat(getComputedStyle(el).borderTopLeftRadius)
                };
              };
              const readLight = () => {
                const moving = Number(getComputedStyle(el).opacity);
                const rim = Number(getComputedStyle(icon,'::before').opacity);
                const glow = Number(getComputedStyle(wave).opacity);
                return {moving,rim,glow,combined:1-(1-moving)*(1-rim),shadow:getComputedStyle(icon).boxShadow};
              };
              const start = {...measure(),...readLight()};
              let began, entry;
              const observer = new MutationObserver(() => {
                if (el.dataset.target !== 'overview') return;
                if (!began) {
                  began=performance.now();
                  entry={ready:nav.classList.contains('pp-pulse-ready'),ripple:getComputedStyle(wave).animationName,...readLight(),
                    calm:wave.querySelector('path').getAttribute('d')===ParkPulseDockRipple.contour(0),
                    orbitRunning:wave.classList.contains('pp-orbit-running')};
                }
                if (!nav.classList.contains('pp-pulse-ready')) return;
                observer.disconnect();
                const phaseStamp=performance.now();
                const phase=-parseFloat(wave.style.getPropertyValue('--pp-orbit-delay'));
                const matrix=new DOMMatrixReadOnly(getComputedStyle(wave).transform);
                const angle=(Math.atan2(matrix.b,matrix.a)*180/Math.PI+360)%360;
                const arrival={...measure(),...readLight(),phase,phaseStamp,angle,
                  calm:wave.querySelector('path').getAttribute('d')===ParkPulseDockRipple.contour(0),
                  orbitRunning:wave.classList.contains('pp-orbit-running')};
                const elapsed=performance.now()-began;
                const ripple=getComputedStyle(wave).animationName;
                const frames=[readLight()];
                const handoffStarted=performance.now();
                function sample() {
                  const frame=readLight();
                  frames.push(frame);
                  if ((frame.moving===0 && frame.rim===1 && frame.glow===1) || performance.now()-handoffStarted>1200) {
                    window.pulseHandoff={start,entry,arrival,elapsed,ripple,frames};
                  } else requestAnimationFrame(sample);
                }
                requestAnimationFrame(sample);
              });
              observer.observe(nav,{subtree:true,attributes:true,attributeFilter:['data-target','class']});
            }""")
            await dock.get_by_role('link',name='Pulse',exact=True).click()
            await page.wait_for_function('window.pulseHandoff !== null')
            handoff = await page.evaluate('window.pulseHandoff')
            assert not handoff['entry']['ready'] and handoff['entry']['ripple']=='none', handoff
            assert handoff['entry']['shadow']==handoff['start']['shadow'], handoff
            assert handoff['entry']['moving'] >= .99 and handoff['entry']['rim']==0 and handoff['entry']['glow']==0, handoff
            assert handoff['entry']['calm'] and not handoff['entry']['orbitRunning'], handoff
            assert handoff['arrival']['distance'] <= 2 and handoff['arrival']['widthGap'] <= 1.5 and handoff['arrival']['heightGap'] <= 1.5, handoff
            assert handoff['arrival']['moving'] >= .98 and handoff['arrival']['glow'] < .2, handoff
            assert handoff['elapsed'] > 0 and handoff['ripple']=='ppDockOrbit', handoff
            arrival=handoff['arrival']
            assert arrival['calm'] and arrival['orbitRunning'] and 0<=arrival['phase']<4800, handoff
            angle_error=(arrival['angle']-arrival['phase']*360/4800+180)%360-180
            assert abs(angle_error)<12, handoff
            if previous_phase is not None:
                phase_error=(arrival['phase']-previous_phase['phase']-(arrival['phaseStamp']-previous_phase['phaseStamp'])+2400)%4800-2400
                assert abs(phase_error)<80, (previous_phase,arrival,phase_error)
            previous_phase=arrival
            # Overlapping fades must never leave a low-opacity ring or
            # interpolate the unrelated elevation/shadow during the handoff.
            frames=handoff['frames']
            assert min(frame['combined'] for frame in frames) >= .90, handoff
            assert all(frame['shadow']==handoff['start']['shadow'] for frame in frames), handoff
            assert frames[-1]['moving']==0 and frames[-1]['rim']==1 and frames[-1]['glow']==1, handoff
            print(f"PASS {origin} → Pulse: {handoff['arrival']['distance']:.1f}px remaining, min composite rim {min(fr['combined'] for fr in frames):.3f}, resumed orbit {arrival['angle']:.0f}°")
            await settle_pulse()
        await dock.get_by_role('link',name='Trends',exact=True).click()
        await page.wait_for_function(aligned)
        # The neighboring tab and quick re-targeting cannot leave a duplicate
        # outline, a hidden selection or an off-center destination.
        await dock.get_by_role('link',name='Compare',exact=True).click()
        await page.wait_for_function(aligned)
        await dock.get_by_role('link',name='Pulse',exact=True).evaluate('el => el.click()')
        await expect(dock.get_by_role('link',name='Pulse',exact=True)).to_have_attribute('aria-current','page')
        await dock.get_by_role('link',name='Attractions',exact=True).evaluate('el => el.click()')
        await page.wait_for_function(aligned)
        await expect(indicator).to_have_css('opacity','1')
        await expect(dock.locator('.pp-dock-ripple')).to_have_css('animation-name','none')
        await expect(dock).not_to_have_class(re.compile(r'\bpp-pulse-ready\b'))
        await page.emulate_media(reduced_motion='reduce')
        await dock.get_by_role('link',name='Pulse',exact=True).click()
        await expect(indicator).to_have_css('opacity','0')
        await expect(indicator).to_have_css('transition-duration','0s')
        await page.wait_for_function(ring_geometry)
        await expect(dock).to_have_class(re.compile(r'\bpp-pulse-ready\b'))
        await expect(dock.locator('.pp-dock-ripple')).to_have_css('animation-name','none')
        await dock.get_by_role('link',name='Trends',exact=True).click()
        await page.wait_for_function(aligned)
        await expect(indicator).to_have_css('opacity','1')
        await expect(indicator).to_have_css('transition-duration','0s')
        assert not errors, errors
        print('PASS dock morph, geometry-synchronized orbit handoff from all four tabs, cancellation and reduced motion')
    finally:
        await page.close()


async def verify_gold_ripple(context, route_request):
    page = await context.new_page()
    await page.clock.set_fixed_time(NOW)
    await page.route('**/*', route_request)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    try:
        await page.goto(ORIGIN+'/#/overview')
        winner = page.locator('#ppCompactOverview .pp-best-park-outline')
        ripple = page.locator('#ppCompactOverview .pp-best-park-ripple')
        await expect(winner).to_have_attribute('data-park','magic_kingdom')
        await expect(ripple).to_have_count(0)
        await page.emulate_media(reduced_motion='no-preference')
        await page.evaluate('ParkPulseMotion.setEnabled(true)')
        await winner.scroll_into_view_if_needed()
        await expect(ripple).to_have_count(1)
        await expect(ripple).to_have_attribute('aria-hidden','true')
        await expect(ripple).to_be_visible()
        assert await ripple.evaluate("""el => {
          const card=el.parentElement, c=card.getBoundingClientRect(), s=el.getBoundingClientRect();
          return card.classList.contains('pp-best-park-outline') &&
            Math.abs(c.left-s.left-8)<.6 && Math.abs(c.top-s.top-8)<.6 &&
            Math.abs(s.width-c.width-16)<.6 && Math.abs(s.height-c.height-16)<.6 &&
            getComputedStyle(el).pointerEvents==='none' && el.querySelector('path').getAttribute('d').length>100;
        }""")
        old = await ripple.locator('path').get_attribute('d')
        await page.wait_for_function("""old => document.querySelector('.pp-best-park-ripple path')?.getAttribute('d')!==old""", arg=old)
        await expect(winner.locator('.pp-best-park-sparkles')).to_have_count(1)
        # Disabled animations preserve the native outline but remove the frame loop.
        await page.evaluate('ParkPulseMotion.setEnabled(false)')
        await expect(ripple).to_have_count(0)
        await expect(winner).to_have_count(1)
        await page.evaluate('ParkPulseMotion.setEnabled(true)')
        await expect(ripple).to_have_count(1)
        await page.emulate_media(reduced_motion='reduce')
        await expect(ripple).to_have_count(0)
        await page.emulate_media(reduced_motion='no-preference')
        await expect(ripple).to_have_count(1)
        # Opening a quadrant pauses the background ripple. No cloned SVG in
        # the transition ghost, and the existing detail sparkles remain.
        await winner.click()
        await expect(page.locator('#ppParkExpand')).to_be_visible()
        await expect(ripple).to_have_count(0)
        await expect(page.locator('#ppParkExpand .pp-best-park-ripple')).to_have_count(0)
        await page.keyboard.press('Escape')
        await expect(page.locator('#ppParkExpand')).to_be_hidden()
        await expect(ripple).to_have_count(1)
        # Live recommendation changes transfer the effect to only the new winner.
        await page.evaluate("""() => {parkData=structuredClone(parkData);parkData.parks.epcot.rides[0].wait_time=5;PPUI.snapshot.schedule();}""")
        await expect(winner).to_have_attribute('data-park','epcot')
        await expect(ripple).to_have_count(1)
        assert await ripple.evaluate("el=>el.parentElement.dataset.park")=='epcot'
        await page.evaluate("parkData.updated_at='2026-12-08T15:30:00Z';PPUI.snapshot.schedule()")
        await expect(winner).to_have_count(0)
        await expect(ripple).to_have_count(0)
        assert not errors, errors
        print('PASS gold quadrant pulse: exact native rim, motion, preference, modal, winner transfer and stale clearing')
    finally:
        await page.close()


async def verify_park_wait_sweep(context, route_request):
    page=await context.new_page()
    await page.clock.set_fixed_time(NOW)
    await page.emulate_media(reduced_motion='no-preference')
    await page.add_init_script("""(() => {
      localStorage.setItem('wdw_animations_enabled','true');
      window.parkSweepStrokes=[];window.parkSweepDots=[];window.parkSweepPixels=[];
      const stroke=CanvasRenderingContext2D.prototype.stroke,lineTo=CanvasRenderingContext2D.prototype.lineTo,
        arc=CanvasRenderingContext2D.prototype.arc,ends=new WeakMap();
      CanvasRenderingContext2D.prototype.lineTo=function(x,y){ends.set(this,x);return lineTo.call(this,x,y);};
      CanvasRenderingContext2D.prototype.stroke=function(...args){
        if(this.canvas.id==='trendChart'){
          const chart=window.Chart?.getChart(this.canvas),f=chart?.$ppParkSweep;
          const kind=['#fff6d7','#f6c35c'].includes(this.strokeStyle)?'gold':
            ['#f0e6ff','#dbcaff'].includes(this.strokeStyle)?'violet':null;
          if(f&&kind)parkSweepStrokes.push({kind,x:ends.get(this),edge:f.edge,elapsed:f.elapsed});
        }
        return stroke.apply(this,args);
      };
      CanvasRenderingContext2D.prototype.arc=function(x,y,r,...args){
        if(this.canvas.id==='trendChart'){
          const f=window.Chart?.getChart(this.canvas)?.$ppParkSweep;
          if(f&&['#ff5d7a','#a91e36'].includes(this.fillStyle)&&r>=3&&r<=6.3)
            parkSweepDots.push({x,r,edge:f.edge,elapsed:f.elapsed});
        }
        return arc.call(this,x,y,r,...args);
      };
      function capture(){
        const el=document.getElementById('trendChart'),c=el&&window.Chart?.getChart(el);
        if(c?.$parkSeries&&c.chartArea&&c.width&&c.height){
          const futureIndex=c.$parkSeries.hours.indexOf(16),earlyIndex=c.$parkSeries.hours.indexOf(9),
            f=c.getDatasetMeta(1).data[futureIndex], e=c.getDatasetMeta(0).data[earlyIndex];
          if(f&&!f.skip&&e&&!e.skip){
            const d=c.currentDevicePixelRatio;
            const alpha=(x,y)=>c.ctx.getImageData(Math.round(x*d),Math.round(y*d),1,1).data[3];
            parkSweepPixels.push([alpha(e.x,c.scales.y.getPixelForValue(7.5)),alpha(f.x,f.y)]);
          }
        }
        if(parkSweepPixels.length<360)requestAnimationFrame(capture);
      }
      requestAnimationFrame(capture);
    })()""")
    await page.route('**/*',route_request)
    points=[[f'2026-12-08T{hour:02d}:00:00Z',wait] for hour,wait in [(13,12),(14,20),(15,28),(16,35)]]
    async def history(route):
        await route.fulfill(json={'updated_at':STAMP,'rides':{rid:{'name':ride['name'],'points':points} for rid,ride in RIDES.items()}},
                            headers={'Access-Control-Allow-Origin':'*'})
    async def summary(route):
        buckets={f'tue_{h:02d}':{'avg_wait':15+(h%5)*3+1,'samples':50} for h in range(8,18)}
        await route.fulfill(json={'updated_at':STAMP,'rides':{rid:{'name':ride['name'],'buckets':buckets} for rid,ride in RIDES.items()}},
                            headers={'Access-Control-Allow-Origin':'*'})
    async def closures(route):
        await route.fulfill(json={'schema_version':1,'updated_at':STAMP,'tracking_started_at':'2026-12-01T05:00:00Z','events':[
            {'park_id':6,'ride_id':1,'ride_name':'Space Mountain','category':'temporary','state':'completed','first_closed_at':'2026-12-08T14:20:00Z',
             'last_closed_at':'2026-12-08T14:25:00Z','first_reopened_at':'2026-12-08T14:30:00Z'},
            {'park_id':6,'ride_id':1,'ride_name':'Space Mountain','category':'temporary','state':'completed','first_closed_at':'2026-12-08T15:40:00Z',
             'last_closed_at':'2026-12-08T15:45:00Z','first_reopened_at':'2026-12-08T15:50:00Z'}]},headers={'Access-Control-Allow-Origin':'*'})
    await page.route('**/api/history-24h',history)
    await page.route('**/api/historical-summary',summary)
    await page.route('**/api/closure-events',closures)
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    try:
        await page.goto(ORIGIN+'/#/park/magic_kingdom/trends')
        chart=page.locator('#trendChart')
        await expect(chart).to_be_visible()
        await page.wait_for_function("chartInstance?.$ppParkSweep && parkSweepStrokes.some(x=>x.kind==='gold') && parkSweepStrokes.some(x=>x.kind==='violet')")
        await page.wait_for_function("chartInstance?.$pcHits?.length===2")
        await page.wait_for_function("""() => {
          const c=chartInstance,f=c?.$ppParkSweep,last=c?.getDatasetMeta(0).data.filter(p=>!p.skip).at(-1);
          return f&&last&&f.edge>last.x+f.width+2&&parkSweepStrokes.some(p=>p.kind==='violet'&&p.x>last.x+f.width);
        }""")
        await page.wait_for_function("chartInstance?.$parkSeries && chartInstance.$ppParkSweep===null")
        data=await page.evaluate("""() => {
          const frames=new Map();for(const p of parkSweepStrokes){
            const f=frames.get(p.elapsed)||{edge:p.edge};f[p.kind]=Math.max(f[p.kind]??-Infinity,p.x);frames.set(p.elapsed,f);
          }
          return {same:[...frames.values()].some(f=>Number.isFinite(f.gold)&&Number.isFinite(f.violet)&&Math.abs(f.gold-f.edge)<1&&Math.abs(f.violet-f.edge)<1),
            noAhead:parkSweepStrokes.every(p=>p.x<=p.edge+.01),
            dots:parkSweepDots,pixels:parkSweepPixels,strokes:parkSweepStrokes.length};
        }""")
        assert data['same'] and data['noAhead'],data
        assert data['pixels'] and data['pixels'][0][1]==0, 'No fully plotted historical line flash'
        assert any(a>0 and b==0 for a,b in data['pixels']), 'Observed fill precedes future baseline'
        assert data['pixels'][-1][1]>0, 'Historical baseline completes'
        # Marker locations remain fixed, with each dot appearing only after its hour.
        dots=data['dots']
        assert dots and len(set(round(p['x'],2) for p in dots))==2,dots
        assert all(p['x']<=p['edge']+.1 for p in dots),dots
        assert any(3.8<p['r']<5.9 for p in dots),dots
        await page.evaluate("history24h=structuredClone(history24h);renderChart(parkData.parks[activeParkKey])")
        await page.wait_for_timeout(200)
        assert await page.evaluate('parkSweepStrokes.length')==data['strokes']
        # Clicking a marker still opens its own interruption details.
        point=await page.evaluate("""() => {
          const c=chartInstance,hit=c.$pcHits[0],r=c.canvas.getBoundingClientRect();
          return [r.left+hit.markerX*r.width/c.width,r.top+(c.chartArea.bottom-12)*r.height/c.height];
        }""")
        await page.mouse.click(*point)
        await expect(page.locator('.pc-chart-note-park .pc-chart-detail-panel')).to_be_visible()
        # Switching parks initiates a fresh sweep, not a stale continuation.
        await page.locator('#ppHeaderParks [data-park-key="epcot"]').click()
        await page.wait_for_function("chartInstance?.$pc?.key==='epcot'&&!!chartInstance.$ppParkSweep")
        await page.emulate_media(reduced_motion='reduce')
        await page.wait_for_function('chartInstance.$ppParkSweep===null')
        count=await page.evaluate('parkSweepStrokes.length')
        await page.locator('#ppHeaderParks [data-park-key="magic_kingdom"]').click()
        await page.wait_for_function("chartInstance?.$pc?.key==='magic_kingdom'")
        await page.wait_for_timeout(250)
        assert await page.evaluate('chartInstance.$ppParkSweep===null&&parkSweepStrokes.length=== '+str(count))
        assert not errors,errors
        print(f'PASS synchronized park waits, historical continuation, closure bloom, refresh, park switch and reduced motion {page.viewport_size}')
    finally:
        await page.close()


async def verify_ride_timeline(context, route_request):
    page = await context.new_page()
    await page.clock.set_fixed_time(NOW)
    await page.route('**/*', route_request)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    points = [['2026-12-08T15:00:00Z',20],['2026-12-08T15:05:00Z',25],
              ['2026-12-08T15:35:00Z',55],['2026-12-08T15:40:00Z',65],
              ['2026-12-08T15:45:00Z',60],['2026-12-08T15:50:00Z',45]]
    async def live(route):
        data=live_fixture()
        data['parks']['magic_kingdom']['rides'].append(dict(id=3,name="Peter Pan's Flight",land='Fantasyland',is_open=True,wait_time=5,last_updated=STAMP))
        await route.fulfill(json=data,headers={'Access-Control-Allow-Origin':'*'})
    async def history(route):
        await route.fulfill(json={'updated_at':STAMP,'rides':{'1':{'name':'Space Mountain','points':points},
                            '3':{'name':"Peter Pan's Flight",'points':points}}},
                            headers={'Access-Control-Allow-Origin':'*'})
    async def closures(route):
        await route.fulfill(json={'schema_version':1,'updated_at':STAMP,'tracking_started_at':'2026-12-01T05:00:00Z','events':[
            {'park_id':6,'ride_id':1,'category':'temporary','state':'completed','first_closed_at':'2026-12-08T15:10:00Z',
             'last_closed_at':'2026-12-08T15:15:00Z','first_reopened_at':'2026-12-08T15:20:00Z'},
            {'park_id':6,'ride_id':1,'category':'unknown','state':'interrupted','first_closed_at':'2026-12-08T15:29:00Z',
             'last_closed_at':'2026-12-08T15:30:00Z','start_uncertain':True}]},headers={'Access-Control-Allow-Origin':'*'})
    async def archive(route):
        await route.fulfill(json={'days':{'2026-12-07':[[1796655600,30],[1796655900,35]]}},headers={'Access-Control-Allow-Origin':'*'})
    await page.route('**/api/live-wait-times',live)
    await page.route('**/api/history-24h',history)
    await page.route('**/api/closure-events',closures)
    await page.route('**/api/ride-history?*',archive)
    try:
        await page.goto(ORIGIN+'/#/park/magic_kingdom/attractions')
        await page.emulate_media(reduced_motion='no-preference')
        await page.evaluate('ParkPulseMotion.setEnabled(true)')
        # Record only the luminous pulse strokes, not Chart.js's gold data line.
        await page.evaluate("""() => {
          window.rideMotionTrace=[];
          const animate=Element.prototype.animate;
          Element.prototype.animate=function(frames,options){
            if(this.closest('#rideModalOverlay,#hmModalOverlay')||this.matches('.pp-ride-exit-ghost,.pp-ride-exit-ghost .ride-modal,.pp-ride-part-ghost')){
              rideMotionTrace.push({cls:this.className,id:this.id,duration:options.duration,frames});
            }
            return animate.call(this,frames,options);
          };
          window.sweepStrokes=0;
          window.loopStrokes=0;
          window.loopTrace=[];
          window.markerTrace=[];
          window.expandedBaseClears=0;
          const ends=new WeakMap();
          const isGold=ctx=>ctx.canvas.classList.contains('pp-ride-loop-light')&&['#dc920e','#ffd477','#fff0be','#fff5d0'].includes(ctx.strokeStyle);
          const arc=CanvasRenderingContext2D.prototype.arc;
          CanvasRenderingContext2D.prototype.arc=function(x,y,r,...args){
            if(this.canvas.classList.contains('pp-ride-loop-light')&&Math.abs(r-6.2)<.01)markerTrace.push([x,y]);
            return arc.call(this,x,y,r,...args);
          };
          const lineTo=CanvasRenderingContext2D.prototype.lineTo;
          const clear=CanvasRenderingContext2D.prototype.clearRect;
          CanvasRenderingContext2D.prototype.lineTo=function(x,y){
            if(isGold(this))ends.set(this,Math.max(ends.get(this)??-Infinity,x));
            return lineTo.call(this,x,y);
          };
          CanvasRenderingContext2D.prototype.clearRect=function(...args){
            if(this.canvas.classList.contains('pp-ride-loop-light')){
              if(ends.has(this))loopTrace.push(ends.get(this));
              ends.delete(this);
            }
            if(this.canvas.id==='rideModalSparkline'&&this.canvas.closest('.pp-ride-expanded'))expandedBaseClears++;
            return clear.apply(this,args);
          };
          window.paintSamples=[];
          function capturePaint(){
            const c=sparklineInstance;
            if(c?.ctx&&c.chartArea&&c.width&&c.height){
              // Sample inside the two real filled segments, safely away from
              // the plotted line, closure bands and horizontal grid ticks.
              const alpha=t=>{
                const d=c.currentDevicePixelRatio,x=c.scales.x.getPixelForValue(Date.parse(t)),
                  y=c.scales.y.getPixelForValue(12.5);
                return c.ctx.getImageData(Math.round(x*d),Math.round(y*d),1,1).data[3];
              };
              paintSamples.push([alpha('2026-12-08T15:02:00Z'),alpha('2026-12-08T15:43:00Z')]);
            }
            if(paintSamples.length<360)requestAnimationFrame(capturePaint);
          }
          requestAnimationFrame(capturePaint);
          const original=CanvasRenderingContext2D.prototype.stroke;
          CanvasRenderingContext2D.prototype.stroke=function(...args){
            if(this.canvas.id==='rideModalSparkline' && ['#fff6d7','#f6c35c'].includes(this.strokeStyle)) sweepStrokes++;
            if(isGold(this))loopStrokes++;
            return original.apply(this,args);
          };
        }""")
        await page.locator('#ridesBody .ride-row').first.click()
        modal=page.locator('#rideModalOverlay')
        toggle=modal.locator('.pp-ride-chart-expand')
        chart=modal.locator('#rideModalSparkline')
        detail=modal.locator('.pp-ride-timeline')
        await expect(chart).to_be_visible(timeout=15000)
        assert await page.evaluate("rideMotionTrace.some(a=>a.id==='rideModalOverlay'&&a.frames[0].opacity===0)")
        assert await page.evaluate("rideMotionTrace.some(a=>a.cls==='ride-modal'&&a.duration===360)")
        await expect(toggle).to_have_attribute('aria-expanded','false')
        await expect(detail).to_be_hidden()
        await page.wait_for_function('!!sparklineInstance?.chartArea && sweepStrokes>0')
        # Half-speed sweep: the final segment is still unpainted at the old
        # animation duration, then fully painted by the new settling time.
        await page.wait_for_timeout(1800)
        assert await page.evaluate('paintSamples.at(-1)[1]')==0, 'Sweep finished too early'
        await page.wait_for_timeout(2300)
        # Pulse is once per opening, not per ordinary redraw.
        count=await page.evaluate('sweepStrokes')
        samples=await page.evaluate('paintSamples')
        assert samples and samples[0][1]==0, ('No fully painted flash',samples[:5])
        assert any(left>0 and right==0 for left,right in samples), ('Painted left, unpainted right',samples[:30])
        assert samples[-1][0]>0 and samples[-1][1]>0, ('Both fill segments finish painted',samples[-5:])
        first_right=next(i for i,(_,right) in enumerate(samples) if right>0)
        assert any(left>0 for left,_ in samples[:first_right]), samples[:first_right]
        # Sample the actual canvas, not just the CSS legend. The uncertain
        # interval must be violet, distinct from red closures and gold waits.
        assert await page.evaluate("""() => {
          const c=sparklineInstance,d=c.currentDevicePixelRatio;
          const pixel=t=>Array.from(c.ctx.getImageData(
            Math.round(c.scales.x.getPixelForValue(Date.parse(t))*d),
            Math.round(c.scales.y.getPixelForValue(12.5)*d),1,1).data);
          const violet=pixel('2026-12-08T15:29:30Z'),red=pixel('2026-12-08T15:12:00Z');
          return violet[3]>0&&violet[2]>violet[0]+15&&violet[2]>violet[1]+30&&
            red[3]>0&&red[0]>red[2]+30&&red[0]>red[1]+30;
        }"""), 'Violet unclassified shading and red recorded closures were painted'
        note=modal.locator('#rideModalSparklineClosureNote')
        info=note.get_by_role('button',name='About closure data')
        region=note.locator('.pc-ride-info-region')
        await expect(info).to_be_visible()
        await expect(info).to_have_attribute('aria-expanded','false')
        assert await info.evaluate("(el)=>getComputedStyle(el).textDecorationLine==='none' && getComputedStyle(el).borderRadius==='999px'")
        await expect(region).to_be_hidden()
        assert await note.evaluate("""el=>{
          const pill=el.querySelector('.pc-ride-info-pill').getBoundingClientRect(),shade=el.querySelector('.pc-chart-toggle').getBoundingClientRect();
          return pill.left>=shade.right-1&&Math.abs((pill.top+pill.bottom)-(shade.top+shade.bottom))<5;
        }"""), 'Relevant controls fit on one row'
        await info.click()
        await expect(info).to_have_attribute('aria-expanded','true')
        await expect(region).to_be_visible()
        await expect(region).to_contain_text('violet marks unclassified interruptions')
        await expect(region).to_contain_text('Missing wait readings do not establish a closure')
        assert await page.locator('#rideModalOverlay').is_visible()
        await page.evaluate('renderDayNav("ride",dayNavState.ride)')
        await expect(info).to_have_attribute('aria-expanded','true')
        await expect(region).to_be_visible()
        await info.click()
        await expect(info).to_have_attribute('aria-expanded','false')
        await expect(region).to_be_hidden()
        await note.locator('input').uncheck()
        await note.locator('input').check()
        assert await page.evaluate('sweepStrokes')==count
        compact=await chart.bounding_box()
        await chart.click(position={'x':compact['width']*.55,'y':compact['height']*.5})
        await expect(toggle).to_have_attribute('aria-expanded','true')
        await expect(detail).to_be_visible()
        await expect(detail.locator('.pp-ride-event')).to_have_count(2)
        await expect(detail.locator('.pp-ride-event').first).to_contain_text('10 min between first closed and reopened')
        await expect(detail.locator('.pp-ride-event').nth(1)).to_contain_text('start unknown')
        await expect(detail.locator('.pp-ride-event').nth(1)).to_contain_text('Not recorded')
        assert await detail.evaluate("""el=>{
          const swatch=getComputedStyle(el.querySelector('.pp-ride-legend-unknown')),
            card=getComputedStyle(el.querySelector('.pp-ride-event[data-category=unknown]')),
            edge=swatch.borderTopColor.match(/[0-9.]+/g).map(Number);
          return swatch.borderTopStyle==='dashed'&&edge[2]>edge[0]&&edge[2]>edge[1]&&
            card.borderLeftColor===swatch.borderTopColor;
        }"""), 'The expanded legend and event accent match the violet chart shading'
        await expect(detail.locator('.pp-ride-gap')).to_have_count(1)
        await expect(detail.locator('.pp-ride-gap')).to_contain_text('14 min between reports')
        assert await page.evaluate("rideMotionTrace.some(a=>a.cls==='ride-modal'&&a.duration===420&&a.frames[0].transform.includes('scale'))")
        assert await page.evaluate("rideMotionTrace.some(a=>a.cls==='ride-modal-sparkline-wrap'&&a.duration===420)")
        assert await page.evaluate("rideMotionTrace.some(a=>a.cls==='chart-title-row'&&a.duration===420)")
        assert await page.evaluate("rideMotionTrace.some(a=>a.cls.includes('pc-chart-note')&&a.duration===420)")
        await page.wait_for_function("!document.querySelector('#rideModalOverlay .ride-modal').getAnimations().length && !document.querySelector('#rideModalOverlay .ride-modal-sparkline-wrap').getAnimations().length")
        await page.wait_for_function('sparklineInstance.height>=215')
        assert await chart.evaluate('(el)=>el.getBoundingClientRect().height>=215 && el.closest(".ride-modal").getBoundingClientRect().width<=innerWidth')
        loop=modal.locator('.pp-ride-loop-light')
        await expect(loop).to_be_visible()
        assert await loop.evaluate('(el)=>getComputedStyle(el).pointerEvents==="none" && el.width===sparklineInstance.canvas.width && el.height===sparklineInstance.canvas.height')
        await page.wait_for_function('loopStrokes>5')
        await page.wait_for_function("""() => {
          const c=sparklineInstance,p=markerTrace.at(-1);
          return p&&Math.abs(p[0]-c.scales.x.getPixelForValue(Date.parse('2026-12-08T15:50:00Z')))<.05&&
            Math.abs(p[1]-c.scales.y.getPixelForValue(45))<.05;
        }""")
        await page.wait_for_timeout(400)
        baseline=await chart.evaluate('(el)=>el.toDataURL()')
        clears=await page.evaluate('expandedBaseClears')
        # Observe the end of a pass AND the next left-to-right pass, with
        # identical base pixels and no per-frame redraws of the data canvas.
        await page.wait_for_function('loopTrace.some((x,i)=>i&&loopTrace[i-1]-x>sparklineInstance.width*.4)',timeout=12000)
        assert await chart.evaluate('(el)=>el.toDataURL()')==baseline
        assert await page.evaluate('expandedBaseClears')==clears
        await page.evaluate('ParkPulseMotion.setEnabled(false)')
        await expect(loop).to_have_count(0)
        stopped=await page.evaluate('loopStrokes')
        marker_stopped=await page.evaluate('markerTrace.length')
        await page.wait_for_timeout(200)
        assert await page.evaluate('loopStrokes')==stopped
        assert await page.evaluate('markerTrace.length')==marker_stopped
        assert await page.evaluate("""() => {
          const c=sparklineInstance,d=c.currentDevicePixelRatio;
          const x=c.scales.x.getPixelForValue(Date.parse('2026-12-08T15:50:00Z')),y=c.scales.y.getPixelForValue(45);
          const pixel=c.ctx.getImageData(Math.round(x*d),Math.round(y*d),1,1).data;
          return pixel[3]===255&&pixel[1]>pixel[0]&&pixel[2]>pixel[0];
        }"""), 'Static selected reading remains visible without animations'
        await page.evaluate('ParkPulseMotion.setEnabled(true)')
        await expect(loop).to_be_visible()
        # Scrub the actual graph, inspecting recorded closure and nonclosure gap.
        for timestamp,expected in [('2026-12-08T15:12:00Z','Recorded closure'),('2026-12-08T15:23:00Z','No wait readings'),('2026-12-08T15:40:00Z','65 min posted wait')]:
            coords=await page.evaluate("""t=>{const c=sparklineInstance,r=c.canvas.getBoundingClientRect();
             return {x:r.left+c.scales.x.getPixelForValue(Date.parse(t))*r.width/c.width,y:r.top+(c.chartArea.top+c.chartArea.bottom)/2*r.height/c.height}}""",timestamp)
            await page.mouse.click(coords['x'],coords['y'])
            await expect(detail.locator('.pp-ride-reading')).to_contain_text(expected)
            if expected=='65 min posted wait':
                await page.wait_for_function("""() => {
                  const c=sparklineInstance,p=markerTrace.at(-1);
                  return p&&Math.abs(p[0]-c.scales.x.getPixelForValue(Date.parse('2026-12-08T15:40:00Z')))<.05&&
                    Math.abs(p[1]-c.scales.y.getPixelForValue(65))<.05;
                }""")
            else:
                # The ripple is drawn only for actual recorded wait values,
                # never around an invented point in a closure or missing gap.
                await page.wait_for_timeout(80)
                marks=await page.evaluate('markerTrace.length')
                await page.wait_for_timeout(180)
                assert await page.evaluate('markerTrace.length')==marks
        # A sustained drag moves the inspector rather than opening a different view.
        r=await chart.bounding_box()
        await page.mouse.move(r['x']+r['width']*.37,r['y']+r['height']*.4)
        await page.mouse.down()
        await page.mouse.move(r['x']+r['width']*.92,r['y']+r['height']*.4,steps=8)
        await page.mouse.up()
        await expect(detail.locator('.pp-ride-reading')).to_contain_text('posted wait')
        range_control=detail.locator('input')
        await range_control.focus()
        original=await page.locator('#rideModalDayLabel').inner_text()
        await range_control.press('ArrowLeft')
        await expect(page.locator('#rideModalDayLabel')).to_have_text(original)
        # Explicit day navigation remains available in expanded mode and does not replay the sweep.
        await page.locator('#rideModalPrevDay').click()
        await expect(toggle).to_have_attribute('aria-expanded','true')
        await expect(detail.locator('.pp-ride-event')).to_have_count(0)
        await expect(note).to_be_hidden()
        await expect(info).to_have_count(0)
        await page.locator('#rideModalNextDay').click()
        await expect(detail.locator('.pp-ride-event')).to_have_count(2)
        await expect(info).to_be_visible()
        await expect(info).to_have_attribute('aria-expanded','false')
        assert await page.evaluate('sweepStrokes')==count
        await page.keyboard.press('Escape')
        await expect(toggle).to_have_attribute('aria-expanded','false')
        await expect(modal).to_be_visible()
        await expect(loop).to_have_count(0)
        assert await page.evaluate("rideMotionTrace.some(a=>a.cls==='ride-modal'&&a.duration===350)")
        # Interrupt an in-progress collapse with expansion, then reverse
        # again. Logical state stays immediate and no transforms linger.
        await toggle.evaluate('(el)=>el.click()')
        await page.wait_for_timeout(75)
        await toggle.evaluate('(el)=>el.click()')
        await expect(toggle).to_have_attribute('aria-expanded','false')
        await page.wait_for_function("!document.querySelector('#rideModalOverlay .ride-modal').getAnimations().length && !document.querySelectorAll('.pp-ride-part-ghost').length")
        assert await page.evaluate("getComputedStyle(document.querySelector('#rideModalOverlay .ride-modal')).transform==='none'")
        await page.keyboard.press('Escape')
        await expect(modal).to_be_hidden()
        ghost=page.locator('.pp-ride-exit-ghost')
        await expect(ghost).to_have_count(1)
        assert await ghost.evaluate("(el)=>el.inert && el.getAttribute('aria-hidden')==='true' && !el.querySelector('[id]') && !el.classList.contains('active')")
        await expect(ghost).to_have_count(0)

        # Expanding before the compact sweep finishes settles the base chart
        # immediately and switches to a continuous, non-revealing pulse.
        await page.locator('#ridesBody .ride-row').first.click()
        await expect(chart).to_be_visible()
        await toggle.click()
        await expect(loop).to_be_visible()
        await page.wait_for_function("""() => {
          const c=sparklineInstance,d=c.currentDevicePixelRatio;
          const x=c.scales.x.getPixelForValue(Date.parse('2026-12-08T15:43:00Z')),y=c.scales.y.getPixelForValue(12.5);
          return c.ctx.getImageData(Math.round(x*d),Math.round(y*d),1,1).data[3]>0;
        }""")
        await modal.locator('.ride-modal-close').click()
        await expect(loop).to_have_count(0)
        await expect(ghost).to_have_count(1)
        await expect(ghost).to_have_count(0)
        count=await page.evaluate('sweepStrokes')
        # Reduced motion prevents the packet and a new opening is compact.
        await page.emulate_media(reduced_motion='reduce')
        trace_before=await page.evaluate('rideMotionTrace.length')
        await page.locator('#ridesBody .ride-row').first.click()
        await expect(toggle).to_have_attribute('aria-expanded','false')
        assert await page.evaluate('rideMotionTrace.length')==trace_before
        await page.wait_for_timeout(350)
        assert await page.evaluate('sweepStrokes')==count
        assert await page.evaluate("""() => {
          const c=sparklineInstance,d=c.currentDevicePixelRatio;
          const x=c.scales.x.getPixelForValue(Date.parse('2026-12-08T15:43:00Z')),y=c.scales.y.getPixelForValue(12.5);
          return c.ctx.getImageData(Math.round(x*d),Math.round(y*d),1,1).data[3]>0;
        }"""), 'Reduced motion renders the full graph immediately'
        await page.keyboard.press('Escape')
        # Another ride has history for today's date but no recorded closures;
        # no info button, checkbox, or spare row remains below the chart.
        await page.locator('#ridesBody .ride-row').filter(has_text="Peter Pan's Flight").click()
        await expect(modal.locator('#rideModalName')).to_have_text("Peter Pan's Flight")
        await expect(chart).to_be_visible()
        await expect(note).to_be_hidden()
        assert await note.evaluate('(el)=>el.getBoundingClientRect().height===0')
        await expect(info).to_have_count(0)
        await expect(note.locator('input')).to_have_count(0)
        await toggle.click()
        await expect(detail.locator('.pp-ride-timeline-events')).to_contain_text('No interruptions recorded')
        await expect(note).to_be_hidden()
        await modal.locator('.ride-modal-close').click()
        # The Trends heatmap uses the same expanded chart experience.
        await page.locator('#ppNavigation [data-tab="trends"]').click()
        await page.wait_for_function("document.body.dataset.ppView==='trends' && !document.getElementById('ppNavigationContent').classList.contains('pp-panes-sliding')")
        await page.locator('#heatmapBody tr[data-ride-id="1"]').click()
        hm=page.locator('#hmModalOverlay')
        await hm.locator('.pp-ride-chart-expand').click()
        await expect(hm.locator('.pp-ride-timeline .pp-ride-event')).to_have_count(2)
        await expect(hm.get_by_role('button',name='About closure data')).to_be_visible()
        await expect(hm.locator('.pp-ride-timeline .pp-ride-scrubber')).to_be_visible()
        await expect(hm.locator('.pp-ride-loop-light')).to_have_count(0)
        await page.emulate_media(reduced_motion='no-preference')
        await expect(hm.locator('.pp-ride-loop-light')).to_be_visible()
        await hm.locator('.ride-modal-close').click()
        await expect(hm.locator('.pp-ride-loop-light')).to_have_count(0)
        await expect(ghost).to_have_count(1)
        await expect(ghost).to_have_count(0)
        await expect(hm).to_be_hidden()
        assert not errors,errors
        print(f'PASS expandable compact ride and heatmap timelines, closures, missing readings, scrubbing, day navigation, pulse, reduced motion {page.viewport_size}')
    finally:
        await page.close()


async def verify_trend_insights(context, route_request):
    page = await context.new_page()
    await page.clock.set_fixed_time(NOW)
    await page.route('**/*', route_request)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    async def live(route):
        data = live_fixture()
        data['parks']['magic_kingdom']['hours']['close'] = '21:00'
        rides = data['parks']['magic_kingdom']['rides']
        rides[0]['wait_time'] = 65
        for id, name in [(3,'TRON Lightcycle / Run'),(4,'Big Thunder Mountain Railroad'),(5,'Tiana’s Bayou Adventure')]:
            rides.append(dict(id=id,name=name,land='Fixture land',is_open=True,wait_time=65,last_updated=STAMP))
        await route.fulfill(json=data,headers={'Access-Control-Allow-Origin':'*'})
    async def summary(route):
        records = {str(i): {'buckets': {'tue_11':{'avg_wait':55,'samples':50},
                   'tue_13':{'avg_wait':35,'samples':50},
                   'tue_16':{'avg_wait':10,'samples':2},
                   'tue_20':{'avg_wait':5,'samples':100}}} for i in [1,3,4,5]}
        await route.fulfill(json={'updated_at':STAMP,'rides':records},headers={'Access-Control-Allow-Origin':'*'})
    calls = []
    async def insights(route):
        payload = route.request.post_data_json
        if payload.get('mode') != 'trend':
            await route.fallback()
            return
        calls.append(payload)
        await route.fulfill(json={'source':'ai-assisted','choice':'comparison'})
    await page.route('**/api/live-wait-times',live)
    await page.route('**/api/historical-summary',summary)
    await page.route('**/api/insights',insights)
    try:
        await page.goto(ORIGIN+'/#/park/magic_kingdom/trends')
        park = page.locator('#ppTrendParkInsight')
        await expect(park).to_be_visible(timeout=15000)
        await expect(park.locator('.pp-trend-headline')).to_contain_text('1 PM–2 PM ET')
        await expect(park.locator('.pp-trend-ai')).to_be_visible()
        await expect(park.locator('.pp-trend-data')).to_contain_text('35 min vs 65 min')
        assert await park.evaluate("el => el.getBoundingClientRect().bottom <= document.querySelector('.chart-wrap').getBoundingClientRect().top")
        assert await park.evaluate("el => el.getBoundingClientRect().right <= innerWidth")
        assert len([c for c in calls if c['scope']=='park'])==1
        await page.evaluate('openHeatmapRideModal(1)')
        ride = page.locator('#ppTrendHmInsight')
        await expect(ride).to_be_visible()
        await expect(ride.locator('.pp-trend-ai')).to_be_visible()
        await expect(ride.locator('.pp-trend-headline')).to_contain_text('1 PM–2 PM ET')
        assert len([c for c in calls if c['scope']=='ride'])==1
        # Past dates cannot receive today's advice.
        await page.evaluate("""() => { const state=dayNavState.hm; state.selected='2026-12-07'; renderDayNav('hm',state); }""")
        await expect(ride).to_be_hidden()
        await page.evaluate('closeHeatmapRideModal()')
        # At 6:30 PM, only the closing-hour dip remains. Even with fresh
        # current waits and strong data the actionable card must disappear.
        evening = NOW.replace(hour=23, minute=30)
        await page.clock.set_fixed_time(evening)
        await page.evaluate("""() => {
          parkData=structuredClone(parkData); historicalSummary=structuredClone(historicalSummary);
          parkData.updated_at=historicalSummary.updated_at=new Date().toISOString();
          for (const r of parkData.parks.magic_kingdom.rides) {
            r.last_updated=parkData.updated_at;
            historicalSummary.rides[String(r.id)].buckets.tue_18={avg_wait:55,samples:50};
          }
          PPUI.trendInsights.schedule();
        }""")
        await expect(park).to_be_hidden()
        await page.evaluate('openHeatmapRideModal(1)')
        await expect(page.locator('#hmModalOverlay')).to_be_visible()
        await page.wait_for_timeout(250)
        await expect(ride).to_be_hidden()
        assert len([c for c in calls if c['scope']=='ride'])==1
        await page.evaluate('closeHeatmapRideModal()')
        await page.locator('#ppHeaderParks [data-park-key="epcot"]').click()
        await expect(park).to_be_hidden()
        assert not errors, errors
        print('PASS Trends guidance: park, ride, AI, past-date, closing bias and weak-evidence suppression')
    finally:
        await page.close()


async def verify_compare_popular(context, route_request):
    page = await context.new_page()
    await page.clock.set_fixed_time(NOW)
    await page.route('**/*', route_request)

    async def quick_pick_catalog(route):
        data = live_fixture()
        for park, ride, name in [('magic_kingdom', 11527, 'TRON Lightcycle / Run'),
                                 ('epcot', 2679, 'Frozen Ever After')]:
            data['parks'][park]['rides'].append({
                'id': ride, 'name': name, 'land': 'Fixture land',
                'is_open': True, 'wait_time': 25, 'last_updated': STAMP,
            })
        await route.fulfill(json=data, headers={'Access-Control-Allow-Origin': '*'})

    await page.route('**/api/live-wait-times', quick_pick_catalog)
    try:
        await page.goto(ORIGIN + '/#/compare')
        panel = page.locator('#ppComparePopular')
        summary = panel.locator('summary')
        card = page.get_by_role('group', name='Priority rides', exact=True)
        picker = card.locator('#ppCompareRide')
        await expect(card.locator('#ppComparePopular summary')).to_be_visible()
        await expect(picker).to_be_visible()
        assert await card.evaluate("el => getComputedStyle(el).borderTopWidth === '1px'")
        assert await panel.evaluate("el => getComputedStyle(el).borderLeftWidth === '0px'")
        await expect(panel).not_to_have_attribute('open', '')
        await page.evaluate('ParkPulseMotion.setEnabled(true)')
        await summary.press('Enter')
        await expect(panel).to_have_attribute('open', '')
        await expect(panel.locator('legend')).to_have_text(['EPCOT', 'Magic Kingdom'])
        tron = panel.get_by_role('checkbox', name='TRON Lightcycle / Run')
        frozen = panel.get_by_role('checkbox', name='Frozen Ever After')
        await tron.evaluate('el => { window.originalQuickPick = el; }')
        await tron.press('Space')
        await expect(tron).to_be_checked()
        await expect(tron).to_be_focused()
        assert await tron.evaluate('el => window.originalQuickPick === el')
        await expect(page.locator('#ppRideCount')).to_have_text('1 / 20')
        await expect(picker.locator('option[value="11527"]')).to_have_count(0)
        await picker.select_option('2679')
        await expect(frozen).to_be_checked()
        await expect(page.locator('#ppRideCount')).to_have_text('2 / 20')
        await page.locator('#ppCompareForm button[type=submit]').click()
        await expect(page.locator('#ppCompareResults')).to_be_visible()
        assert parse_qs(urlsplit(page.url).fragment.split('?')[1])['ride'] == ['11527', '2679']
        await frozen.press('Space')
        await expect(page.locator('#ppRideCount')).to_have_text('1 / 20')
        await expect(frozen).not_to_be_checked()
        await expect(page.locator('#ppCompareResults')).to_be_visible()
        assert parse_qs(urlsplit(page.url).fragment.split('?')[1])['ride'] == ['11527']
        await page.reload()
        await expect(summary).to_be_visible()
        await expect(panel).not_to_have_attribute('open', '')
        await page.emulate_media(reduced_motion='reduce')
        await summary.press('Enter')
        await expect(tron).to_be_checked()
        assert await tron.evaluate("el => parseFloat(getComputedStyle(el.nextElementSibling).transitionDuration) < .001")
        await page.locator('#ppCompareReset').click()
        await expect(page.locator('#ppRideCount')).to_have_text('0 / 20')
        await expect(tron).not_to_be_checked()
        # Import only matching parks, keep manual selections, and never alter saved preferences.
        await page.evaluate("""localStorage.setItem('pp_attraction_priorities', JSON.stringify({
          magic_kingdom: ['11527', '1', '355'], epcot: ['2679', '2'], animal_kingdom: ['4439']
        }))""")
        await page.reload()
        shortcut = page.locator('#ppCompareUseFavorites')
        await expect(shortcut).to_contain_text('Add 4 saved rides')
        await expect(page.locator('#ppRideCount')).to_have_text('0 / 20')
        await picker.select_option('11527')
        await expect(shortcut).to_contain_text('Add 3 saved rides')
        await shortcut.click()
        await expect(page.locator('#ppRideCount')).to_have_text('4 / 20')
        await expect(shortcut).to_have_attribute('aria-disabled', 'true')
        await expect(shortcut).to_contain_text('All saved favorites added')
        await expect(shortcut).to_be_focused()
        await page.locator('#ppCompareForm button[type=submit]').click()
        await expect(page.locator('#ppCompareResults')).to_be_visible()
        assert set(parse_qs(urlsplit(page.url).fragment.split('?')[1])['ride']) == {'11527', '1', '2', '2679'}
        await page.locator('#ppCompareRideList [data-remove-ride="2679"]').click()
        await expect(shortcut).to_contain_text('Add 1 saved ride')
        await shortcut.click()
        await expect(page.locator('#ppRideCount')).to_have_text('4 / 20')
        await expect(page.locator('#ppCompareResults')).to_be_visible()
        assert set(parse_qs(urlsplit(page.url).fragment.split('?')[1])['ride']) == {'11527', '1', '2', '2679'}
        assert await page.evaluate("JSON.parse(localStorage.getItem('pp_attraction_priorities')).animal_kingdom") == ['4439']
        print('PASS Compare Popular picks and favorite import')
    finally:
        await page.close()


async def verify_live_refresh(context, route_request):
    page = await context.new_page()
    await page.clock.set_fixed_time(NOW)
    await page.route('**/*', route_request)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    calls = []
    release_manual = asyncio.Event()
    manual_started = asyncio.Event()
    release_outside = asyncio.Event()
    outside_started = asyncio.Event()
    fresh_stamp = '2026-12-08T16:00:10Z'

    async def live(route):
        calls.append(len(calls) + 1)
        if len(calls) == 2:
            manual_started.set()
            await release_manual.wait()
        if len(calls) == 3:
            await route.fulfill(status=503, json={}, headers={'Access-Control-Allow-Origin': '*'})
            return
        if len(calls) == 5:
            outside_started.set()
            await release_outside.wait()
        data = live_fixture()
        if len(calls) >= 4:
            data['updated_at'] = fresh_stamp
        await route.fulfill(json=data, headers={'Access-Control-Allow-Origin': '*'})

    await page.route('**/api/live-wait-times', live)
    try:
        await page.goto(ORIGIN + '/?refresh=1')
        await page.wait_for_function("parkData.updated_at === " + repr(STAMP))
        badge = page.locator('#lastUpdated')
        alert = page.locator('#staleBanner')
        await expect(alert).to_be_hidden()
        await badge.click()
        menu_action = page.locator('#tzDropdown [data-pp-live-refresh]')
        await expect(menu_action).to_be_visible()
        await expect(page.locator('#ppHeaderRefresh')).to_be_hidden()
        dock = page.locator('#ppNavigation')
        await dock.get_by_role('link', name='Attractions').click()
        action = page.get_by_role('button', name='Refresh wait reports')
        await expect(action).to_be_visible()
        await expect(alert).to_be_hidden()
        await expect(page.locator('#ppHeaderParks button')).to_have_count(4)
        await page.locator('#ppHeaderParks').get_by_role('button', name='Magic Kingdom').click()
        await expect(page.locator('#ppHeaderParks [data-park-key=magic_kingdom]')).to_have_attribute('aria-pressed','true')
        # The single-line header preserves the brand, refresh, all four parks
        # and settings without overlap at phone or desktop widths.
        layout = await page.evaluate("""() => {
          const nodes = [document.querySelector('#ppHeaderLogoLink'),
            document.querySelector('#ppHeaderRefresh'),
            ...document.querySelectorAll('#ppHeaderParks button'),
            document.querySelector('#ppGlobalSettingsButton')];
          return nodes.map(el => {
            const r = el.getBoundingClientRect();
            return [r.left,r.right,r.top,r.bottom];
          });
        }""")
        assert all(a[1] <= b[0] + .5 for a,b in zip(layout,layout[1:])), layout
        assert max((r[2]+r[3])/2 for r in layout) - min((r[2]+r[3])/2 for r in layout) <= 2, layout
        assert all(r[0] >= 0 and r[1] <= page.viewport_size['width'] for r in layout), layout
        assert layout[1][1]-layout[1][0] >= 29, layout
        assert 0 <= layout[2][0]-layout[1][1] <= 8, layout
        await page.emulate_media(reduced_motion='no-preference')
        await page.evaluate('ParkPulseMotion.setEnabled(true)')
        ready_color = await action.evaluate('el => getComputedStyle(el).color')
        await action.click()
        await expect(action).to_have_attribute('data-refreshing', 'true')
        await expect(action).to_have_attribute('data-cooldown', 'true')
        # Do not dim the moving arrows while a request is actually running.
        await expect(action.locator('svg')).to_have_css('opacity','1')
        arrows = action.locator('.pp-refresh-arrows')
        await expect(arrows).to_have_css('animation-name','ppLiveRefreshSpin')
        # Sample quarter turns around the SVG's center, not the bounding box
        # of the asymmetric arrow path. The center must not drift.
        frames = await arrows.evaluate("""el => {
          const a = el.getAnimations()[0];
          a.pause();
          const samples = [0,180,360,540].map(t => {
            a.currentTime = t;
            const center = new DOMPoint(12,12).matrixTransform(el.getScreenCTM());
            return {x:center.x,y:center.y,transform:getComputedStyle(el).transform};
          });
          a.play();
          return samples;
        }""")
        assert len(set(f['transform'] for f in frames)) == 4, frames
        assert all(abs(f['x']-frames[0]['x']) < .6 and abs(f['y']-frames[0]['y']) < .6 for f in frames),frames
        await page.emulate_media(reduced_motion='reduce')
        await expect(arrows).to_have_css('animation-name','none')
        await page.emulate_media(reduced_motion='no-preference')
        await expect(page.locator('#ppHeaderRefreshStatus')).to_contain_text('Checking')
        await expect(action).to_have_attribute('aria-disabled', 'true')
        await asyncio.wait_for(manual_started.wait(), timeout=5)
        # Repeated presses during the same request cannot send another one.
        await page.evaluate('requestLiveRefresh(); requestLiveRefresh()')
        assert calls == [1, 2], calls
        popup = page.locator('#ppHeaderRefreshStatus')
        notice = page.locator('#ppHeaderRefreshWrap')
        await expect(notice).to_have_attribute('data-feedback','true')
        release_manual.set()
        await expect(popup).to_contain_text('No newer report yet')
        await expect(action).to_have_attribute('data-report-state', 'success')
        await expect(alert).to_be_hidden()
        assert await page.evaluate('parkData.updated_at') == STAMP
        await expect(action.locator('svg')).to_have_css('opacity','0.82')
        await expect(action).not_to_have_css('color',ready_color)
        # The notice should outlast the former two-second window, but still
        # dismiss on its own before four seconds plus normal paint scheduling.
        await page.wait_for_timeout(2100)
        await expect(notice).to_have_attribute('data-feedback','true')
        await expect(notice).to_have_attribute('data-feedback','false',timeout=2100)
        await expect(popup).to_have_css('opacity','0',timeout=500)
        await expect(action).to_have_attribute('aria-disabled','true')
        await expect(action).to_have_attribute('data-report-state','idle')
        await expect(action.locator('svg')).to_have_css('opacity','0.82')
        await action.evaluate('el => el.click()')
        assert calls == [1,2],calls
        await page.clock.set_fixed_time(NOW.replace(second=15))
        await page.evaluate('renderTimestampBadge()')
        await expect(action).to_have_attribute('data-cooldown','false')
        await expect(action).to_have_attribute('aria-disabled','false')
        await expect(action.locator('svg')).to_have_css('opacity','1')
        await expect(action).to_have_css('color',ready_color)
        await action.click()
        await expect(alert).to_have_attribute('data-report-state', 'failed')
        await expect(alert).to_contain_text('Could not refresh waits')
        await expect(action).to_have_attribute('data-report-state','warning')
        await expect(alert).to_be_visible()
        assert await page.evaluate('parkData.updated_at') == STAMP
        assert calls == [1, 2, 3], calls
        await expect(notice).to_have_attribute('data-feedback','true')
        await popup.click()
        await expect(notice).to_have_attribute('data-feedback','false')
        await expect(popup).to_have_css('pointer-events','none')
        await page.evaluate('renderTimestampBadge()')
        await expect(notice).to_have_attribute('data-feedback','false')

        # Mobile reconnect overrides the five-minute cadence, even while a
        # previous snapshot remains available. Hidden pages recover on reveal.
        await page.evaluate("""() => {
          Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
          window.dispatchEvent(new Event('offline'));
        }""")
        await expect(alert).to_have_attribute('data-report-state', 'offline')
        await expect(alert).to_contain_text('Reconnect to update')
        await page.evaluate("""() => {
          Object.defineProperty(document, 'hidden', { configurable: true, value: true });
          Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
          window.dispatchEvent(new Event('online'));
        }""")
        assert calls == [1, 2, 3], calls
        await page.evaluate("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))")
        await page.wait_for_function("parkData.updated_at === " + repr(fresh_stamp))
        assert calls == [1, 2, 3, 4], calls
        await expect(alert).to_be_hidden()
        await expect(notice).to_have_attribute('data-feedback','false')
        await page.clock.set_fixed_time(NOW.replace(second=35))
        await page.evaluate('renderTimestampBadge()')
        await action.click()
        await asyncio.wait_for(outside_started.wait(), timeout=5)
        await expect(notice).to_have_attribute('data-feedback','true')
        # An outside tap dismisses a pending notice without canceling the
        # fetch, and the result does not pop it back open.
        await page.locator('#ppHeaderParks').get_by_role('button',name='Magic Kingdom').click()
        await expect(notice).to_have_attribute('data-feedback','false')
        release_outside.set()
        await expect(action).to_have_attribute('data-refreshing','false')
        assert calls == [1,2,3,4,5],calls
        await expect(notice).to_have_attribute('data-feedback','false')
        await page.clock.set_fixed_time(NOW.replace(minute=26))
        await page.evaluate('updateTimestamp()')
        await expect(alert).to_have_attribute('data-report-state', 'delayed')
        await expect(alert).to_contain_text('Reports delayed')
        await expect(alert).to_be_visible()
        await page.locator('#ppNavigation').get_by_role('link', name='Attractions').click()
        await expect(alert).to_be_visible()
        await page.locator('#ppNavigation').get_by_role('link', name='Compare').click()
        await expect(alert).to_be_hidden()
        await expect(action).to_be_hidden()
        assert not errors, errors
        print('PASS header live refresh, retained reports, stale alert and reconnect')
    finally:
        release_manual.set()
        release_outside.set()
        await page.close()


async def verify_partial_favorites(context, route_request):
    page = await context.new_page()
    await page.clock.set_fixed_time(NOW)
    await page.add_init_script("""localStorage.setItem('pp_attraction_priorities', JSON.stringify({
      hollywood_studios: ['16342']
    }))""")
    await page.route('**/*', route_request)
    history_reads = []
    release_history = asyncio.Event()

    async def partial_live(route):
        data = live_fixture()
        # All four parks appear in the snapshot, but a saved ride is missing.
        for park, ride, name in [('hollywood_studios', 123, 'Tower of Terror'),
                                 ('animal_kingdom', 110, 'Expedition Everest')]:
            data['parks'][park] = {
                'name': park, 'crowd_score': 4,
                'hours': {'day': '2026-12-08', 'open': '09:00', 'close': '18:00'},
                'rides': [{'id': ride, 'name': name, 'land': 'Fixture land',
                          'is_open': True, 'wait_time': 25, 'last_updated': STAMP}],
            }
        await route.fulfill(json=data, headers={'Access-Control-Allow-Origin': '*'})

    async def history_catalog(route):
        day = parse_qs(urlsplit(route.request.url).query)['month'][0]
        history_reads.append(day)
        await release_history.wait()
        data = month_fixture(day)
        if day == '2026-12':
            data['rides']['16342'] = {'name': 'Rock ’n’ Roller Coaster Starring The Muppets',
                                      'park': 'hollywood_studios', 'qualifies_for_park_average': True,
                                      'days': {day + '-01': {'avg_wait': 40, 'peak_wait': 50, 'samples': 8}}}
        await route.fulfill(json=data, headers={'Access-Control-Allow-Origin': '*'})

    await page.route('**/api/live-wait-times', partial_live)
    await page.route('**/api/history-calendar?*', history_catalog)
    try:
        # Open Overview first so all four live park catalogs are already populated.
        await page.goto(ORIGIN + '/?layout=classic')
        await page.wait_for_function('Object.keys(parkData.parks || {}).length === 4 && Object.values(parkData.parks).every(p => p.rides?.length)')
        await page.get_by_role('navigation', name='Main navigation').get_by_role('link', name='Compare').click()
        await page.locator('[data-compare-parks="A"]').get_by_role('radio', name='Hollywood Studios').check()
        shortcut = page.locator('#ppCompareUseFavorites')
        await expect(shortcut).to_be_visible()
        await shortcut.focus()
        await expect(shortcut).to_contain_text('Loading saved favorites')
        release_history.set()
        await expect(shortcut).to_contain_text('Add 1 saved ride', timeout=5000)
        await expect(shortcut).to_be_focused()
        assert history_reads == ['2026-12'], history_reads
        await shortcut.click()
        await expect(page.locator('#ppRideCount')).to_have_text('1 / 20')
        await expect(page.locator('[data-remove-ride="16342"]')).to_be_visible()
        assert await page.evaluate("JSON.parse(localStorage.getItem('pp_attraction_priorities')).hollywood_studios") == ['16342']
        # A shared comparison for an older month can still resolve the current saved ride.
        history_reads.clear()
        await page.goto(ORIGIN + '/?layout=classic&partial=1#/compare?a=hollywood_studios&ad=2026-11-01&b=magic_kingdom&bd=2026-11-01')
        await expect(shortcut).to_contain_text('Add 1 saved ride')
        await expect(page.locator('#ppRideCount')).to_have_text('0 / 20')
        assert '2026-12' in history_reads, history_reads
        print('PASS saved favorite recovered from partial live catalog and older shared comparison')
    finally:
        release_history.set()
        await page.close()


async def verify_insight_refresh(context, route_request):
    page = await context.new_page()
    await page.clock.set_fixed_time(NOW.replace(minute=29, second=59))
    await page.route('**/*', route_request)
    calls = []
    release_first = asyncio.Event()
    first_started = asyncio.Event()
    response = {
        'source': 'ai-assisted',
        'summary': 'Recorded waits across the park were about 10 minutes shorter on average for Option A (Magic Kingdom on Tue, Dec 1).',
        'detail': 'Pick a few must-do rides to see if they change the call.',
    }

    async def insight(route):
        calls.append(route.request.post_data_json)
        if len(calls) == 1:
            first_started.set()
            await release_first.wait()
        if len(calls) in (3, 4):
            await route.fulfill(status=503, json={})
        elif len(calls) == 5:
            await route.fulfill(json={**response, 'source': 'calculated'})
        else:
            await route.fulfill(json=response)

    await page.route('**/api/insights', insight)
    try:
        await page.goto(ORIGIN + '/?layout=classic#/compare?a=magic_kingdom&ad=2026-12-01&b=epcot&bd=2026-12-01')
        await expect(page.locator('#ppCompareResults')).to_be_visible()
        button = page.get_by_role('button', name='Pulse Insights')
        copy = page.locator('.pp-insight-copy')
        await button.click()
        try:
            await asyncio.wait_for(first_started.wait(), timeout=5)
        except TimeoutError:
            raise AssertionError((await copy.inner_text(), await page.locator('#ppCompareAdvice').inner_text(), page.url, calls))
        # The response begun at :29:59 arrives in the next half-hour.
        await page.clock.set_fixed_time(NOW.replace(minute=30))
        await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        release_first.set()
        await expect(copy).to_contain_text('AI-assisted')
        assert len(calls) == 2, calls
        # An open feedback button must retain keyboard focus through a boundary.
        helpful = page.get_by_role('button', name='Helpful', exact=True)
        await helpful.focus()
        await page.clock.set_fixed_time(NOW.replace(hour=17))
        await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        await expect(helpful).to_be_focused()
        assert len(calls) == 2, calls
        await button.focus()
        # The next request fails; allow one delayed retry, not an endless loop.
        await expect(copy).not_to_contain_text('AI-assisted')
        assert len(calls) == 3, calls
        await expect(copy).to_contain_text('10 minutes')
        await page.clock.set_fixed_time(NOW.replace(hour=17, second=2))
        await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        await page.wait_for_function("document.querySelector('#ppInsightsBody').getAttribute('aria-busy') === 'false'")
        assert len(calls) == 4, calls
        await page.clock.set_fixed_time(NOW.replace(hour=17, second=10))
        await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        await page.wait_for_timeout(100)
        assert len(calls) == 4, calls
        await button.click()
        await page.clock.set_fixed_time(NOW.replace(hour=17, minute=30))
        await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        assert len(calls) == 4, calls
        await button.click()
        await expect(copy).to_contain_text('Based on Park Pulse history')
        assert len(calls) == 5, calls
        await page.clock.set_fixed_time(NOW.replace(hour=17, minute=30, second=30))
        await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        assert len(calls) == 5, calls
        await page.clock.set_fixed_time(NOW.replace(hour=17, minute=31, second=1))
        await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        await page.wait_for_function("document.querySelector('#ppInsightsBody').getAttribute('aria-busy') === 'false'")
        assert len(calls) == 6, calls
        print('PASS Compare refresh catch-up, focus, bounded retry and closed card')
    finally:
        release_first.set()
        await page.close()


async def verify_appearance_modes(browser, route_request):
    context = await browser.new_context(
        viewport={'width': 390, 'height': 844}, color_scheme='light',
        reduced_motion='reduce', timezone_id='America/New_York',
    )
    page = await context.new_page()
    page.set_default_timeout(8000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    await page.route('**/*', route_request)
    await page.clock.set_fixed_time(NOW)
    root = page.locator('html')
    gear = page.get_by_role('button', name='Settings', exact=True)
    group = page.get_by_role('radiogroup', name='Appearance')
    radio = lambda mode: group.get_by_role('radio', name=mode, exact=True)

    async def appearance(preference, effective, settings=True):
        await expect(root).to_have_attribute('data-theme-preference', preference)
        await expect(root).to_have_attribute('data-theme', effective)
        await expect(page.locator('meta[name="theme-color"]')).to_have_attribute(
            'content', '#f7f9fc' if effective == 'light' else '#0f2545')
        assert await root.evaluate('el => getComputedStyle(el).colorScheme') == effective
        logo = page.locator('#ppHeaderLogoLink')
        await expect(logo).to_have_attribute('data-logo-theme', effective)
        await expect(logo.locator('img[data-logo-mode="' + effective + '"]')).to_be_visible()
        assert await logo.locator('img[data-logo-mode="' + effective + '"]').evaluate(
            'el => el.naturalWidth > 0')
        if settings:
            await expect(radio(preference.title())).to_be_checked()
            await expect(group.locator('input:checked')).to_have_count(1)
            # The selected pill is apparent in either theme and remains legible.
            selected = group.locator('input:checked + .pp-theme-option')
            # The selected capsule animates when motion is enabled, so wait
            # for its final computed colors rather than sampling mid-transition.
            await expect(selected).to_have_css(
                'background-color', 'rgb(221, 243, 238)' if effective == 'light' else 'rgb(35, 83, 106)')
            await expect(selected).to_have_css(
                'color', 'rgb(7, 95, 90)' if effective == 'light' else 'rgb(181, 255, 240)')

    async def choose(mode):
        await group.locator('label:has(input[value="' + mode.lower() + '"])').click()

    try:
        await page.goto(ORIGIN + '/?appearance-modes', wait_until='domcontentloaded')
        await expect(gear).to_be_visible()
        await gear.click()
        await appearance('auto', 'light')
        await expect(group.get_by_role('radio')).to_have_count(3)
        # Native radio keyboard navigation selects and focuses the new mode.
        await radio('Auto').focus()
        await page.keyboard.press('ArrowLeft')
        await appearance('dark', 'dark')
        await expect(radio('Dark')).to_be_focused()
        assert await page.evaluate("localStorage.getItem('wdw_theme')") == 'dark'
        await page.emulate_media(color_scheme='dark')
        await page.emulate_media(color_scheme='light')
        await appearance('dark', 'dark')
        await page.reload(wait_until='domcontentloaded')
        await expect(gear).to_be_visible()
        await appearance('dark', 'dark', settings=False)
        await gear.click()
        await appearance('dark', 'dark')

        await choose('Light')
        await appearance('light', 'light')
        await page.emulate_media(color_scheme='dark')
        await appearance('light', 'light')
        await choose('Auto')
        await appearance('auto', 'dark')
        await page.emulate_media(color_scheme='light')
        await appearance('auto', 'light')
        assert await page.evaluate("localStorage.getItem('wdw_theme')") == 'auto'
        assert await page.evaluate("ParkPulseStatusTheme.transitionActive()") is False
        await page.reload(wait_until='domcontentloaded')
        await expect(gear).to_be_visible()
        await appearance('auto', 'light', settings=False)
        await gear.click()
        await appearance('auto', 'light')

        # Auto also follows system changes with the existing smooth transition.
        await page.emulate_media(reduced_motion='no-preference', color_scheme='dark')
        await appearance('auto', 'dark')
        await page.wait_for_function("!ParkPulseStatusTheme.transitionActive()")
        assert await page.evaluate("ParkPulseStatusTheme.transitionMode()") in ('native', 'fallback')
        await page.evaluate("ParkPulseMotion.setEnabled(false)")
        await choose('Light')
        await appearance('light', 'light')
        assert await page.evaluate("ParkPulseStatusTheme.transitionActive()") is False
        assert not errors, errors
        # Preserve the iOS standalone status-bar mode; dynamic theme-color
        # follows the effective theme rather than the saved setting's name.
        await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).to_have_attribute(
            'content', 'black-translucent')
        print('PASS appearance modes, startup, migration, keyboard, system changes and chrome')
    finally:
        await context.close()


async def verify_park_motion(browser, route_request):
    context = await browser.new_context(
        viewport={'width': 390, 'height': 844}, color_scheme='dark',
        reduced_motion='no-preference', timezone_id='America/New_York',
    )
    page = await context.new_page()
    page.set_default_timeout(8000)
    await page.clock.set_fixed_time(NOW)
    await page.route('**/*', route_request)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))

    async def four_parks(route):
        data = live_fixture()
        for key, ride_id, name, ride in (
            ('hollywood_studios', 31, 'Disney’s Hollywood Studios', 'Slinky Dog Dash'),
            ('animal_kingdom', 32, 'Disney’s Animal Kingdom', 'Expedition Everest'),
        ):
            data['parks'][key] = {
                'name': name, 'crowd_score': 4,
                'hours': {'day': '2026-12-08', 'open': '09:00', 'close': '18:00'},
                'rides': [{'id': ride_id, 'name': ride, 'land': 'Fixture land',
                           'is_open': True, 'wait_time': 25, 'last_updated': STAMP}],
            }
        await route.fulfill(json=data, headers={'Access-Control-Allow-Origin': '*'})

    await page.route('**/api/live-wait-times', four_parks)
    try:
        await page.goto(ORIGIN + '/?park-motion=1')
        await page.wait_for_function("document.querySelectorAll('#parkGrid > .park-card').length === 4")
        await page.evaluate('ParkPulseMotion.setEnabled(true)')
        overlay = page.locator('#ppParkExpand')
        for park in ('magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom'):
            tile = page.locator(f'#ppCompactOverview .pp1b-card[data-park="{park}"]')
            await tile.click()
            await expect(overlay).to_have_attribute('data-motion', 'run')
            await expect(overlay.locator('.park-card[data-park-key="' + park + '"]')).to_be_attached()
            measurements = await overlay.evaluate("""el => {
              const panel = el.querySelector('.pp-expand-panel');
              const ghost = el.querySelector('.pp-expand-source-ghost');
              const detail = el.querySelector('.pp-expand-scroll');
              const art = el.querySelector('.pp-expand-art');
              const source = document.querySelector('.pp1b-card.pp-expand-source');
              const moving = el.getAnimations({subtree:true}).filter(a =>
                a.effect.getTiming().duration === 520);
              const opacity = node => Number(getComputedStyle(node).opacity);
              const rect = node => {const r = node.getBoundingClientRect(); return [r.x,r.y,r.width,r.height];};
              const waitBox = detail.querySelector('.park-card[data-park-key="' + el.dataset.park + '"] .pulse-waits');
              const at = t => {
                moving.forEach(a => { a.pause(); a.currentTime = t; });
                return { ghost: opacity(ghost), detail: opacity(detail), art: opacity(art),
                  ghostRect: rect(ghost), clip: getComputedStyle(panel).clipPath,
                  pill: getComputedStyle(waitBox).backgroundImage };
              };
              // All moving parts share one timeline, no separate delayed starts.
              window.parkMotionFrames = moving;
              const start = at(0), middle = at(260), end = at(520);
              at(260);
              return {start, middle, end, source:rect(source),
                timing: moving.map(a => [a.effect.getTiming().duration,a.effect.getTiming().delay])};
            }""")
            assert len(measurements['timing']) == 9, measurements
            assert all(pair == [520, 0] for pair in measurements['timing']), measurements
            assert all(abs(a-b) <= 1.5 for a,b in zip(measurements['start']['ghostRect'], measurements['source'])), measurements
            assert measurements['start']['ghost'] == 1 and measurements['start']['detail'] == 0, measurements
            assert measurements['middle']['ghost'] == 0 and 0 < measurements['middle']['detail'] < 1, measurements
            assert measurements['end']['art'] == 0 and measurements['end']['detail'] == 1, measurements
            assert '0.14' in measurements['start']['pill'], measurements
            assert measurements['start']['pill'] == measurements['middle']['pill'] == measurements['end']['pill'], measurements
            assert measurements['start']['clip'] != measurements['middle']['clip'] != measurements['end']['clip'], measurements
            if park == 'animal_kingdom':
                # Mid-flight dismissal must reverse from the sampled frame.
                await page.keyboard.press('Escape')
                await expect(overlay).to_be_hidden()
                await expect(tile).to_be_focused()
            else:
                await page.evaluate('parkMotionFrames.forEach(a => a.play())')
                await expect(overlay).not_to_have_attribute('data-motion', 'run')
                await expect(overlay.locator('.pp-expand-source-ghost > *')).to_have_count(0)
                await overlay.get_by_role('button', name='Close park details').click()
                await expect(overlay).to_have_attribute('data-motion', 'run')
                reverse = await overlay.evaluate("""el => {
                  const ghost = el.querySelector('.pp-expand-source-ghost');
                  const detail = el.querySelector('.pp-expand-scroll');
                  const anims = el.getAnimations({subtree:true}).filter(a =>
                    a.effect.getTiming().duration === 420);
                  const at = t => {anims.forEach(a => {a.pause(); a.currentTime = t;});
                    return [Number(getComputedStyle(ghost).opacity), Number(getComputedStyle(detail).opacity)];};
                  const start = at(0), end = at(420); at(210);
                  window.parkCloseFrames = anims;
                  return { start, end, timing: anims.map(a => a.effect.getTiming().duration) };
                }""")
                assert reverse['start'] == [0, 1] and reverse['end'] == [1, 0], reverse
                assert all(t == 420 for t in reverse['timing']), reverse
                await page.evaluate('parkCloseFrames.forEach(a => a.play())')
                await expect(overlay).to_be_hidden()
                await expect(tile).to_be_focused()
            assert await page.evaluate("!document.getElementById('ppNavigationContent').inert")
            await expect(overlay.locator('.pp-expand-source-ghost > *')).to_have_count(0)

        # System reduced motion changing mid-opening settles the existing dialog.
        tile = page.locator('#ppCompactOverview .pp1b-card[data-park="magic_kingdom"]')
        await tile.click()
        await expect(overlay).to_have_attribute('data-motion', 'run')
        await page.emulate_media(reduced_motion='reduce')
        await expect(overlay).not_to_have_attribute('data-motion', 'run')
        await expect(overlay.locator('.pp-expand-source-ghost > *')).to_have_count(0)
        await page.keyboard.press('Escape')
        await expect(overlay).to_be_hidden()
        await expect(tile).to_be_focused()
        assert not errors, errors
        print('PASS four park shared-card morphs, reverse timeline, interruption and reduced motion')
    finally:
        await context.close()


async def verify_tilt(browser, route_request, url='https://park-pulse.test/'):
    # Simulate iOS permission gating and a returning visitor with the old saved opt-in.
    context = await browser.new_context(has_touch=True, is_mobile=True, viewport={'width': 390, 'height': 844})
    try:
        page = await context.new_page()
        page.set_default_timeout(8000)
        if route_request:
            await page.clock.set_fixed_time(NOW)
            await page.route('**/*', route_request)
        await page.add_init_script("""(() => {
          localStorage.setItem('pp_parallax', '1');
          window.asks = 0;
          DeviceOrientationEvent.requestPermission = async () => ++window.asks === 1 ? 'denied' : 'granted';
        })()""")
        await page.goto(url, wait_until='domcontentloaded')
        switch = page.locator('#ppParallaxSwitch')
        gear = page.locator('#ppGlobalSettingsButton')
        close = page.locator('[data-pp-close-settings]')
        tile = page.locator('#ppCompactOverview .pp1b-card').first
        banner = page.locator('.pp-best-toggle')
        await expect(switch).to_be_attached()
        await expect(switch).not_to_be_checked()
        await banner.tap()
        await banner.tap()
        await tile.tap()
        await expect(page.locator('#ppParkExpand')).to_be_visible()
        assert await page.evaluate('[asks, ParkPulseParallax.isRunning()]') == [0, False]
        await page.keyboard.press('Escape')
        await gear.tap()
        await switch.click()
        await expect(switch).not_to_be_checked()
        assert await page.evaluate('asks') == 1
        await close.tap()
        await banner.tap()
        assert await page.evaluate('[asks, ParkPulseParallax.isRunning()]') == [1, False]
        await gear.tap()
        await switch.check()
        await close.tap()
        await tile.tap()
        await expect(page.locator('#ppParkExpand')).to_have_attribute('data-parallax', 'on')
        assert await page.evaluate('[asks, ParkPulseParallax.isRunning()]') == [2, True]
        await page.keyboard.press('Escape')
        await gear.tap()
        await switch.uncheck()
        assert await page.evaluate('[asks, ParkPulseParallax.isRunning()]') == [2, False]
        print('PASS tilt permissions')
    finally:
        await context.close()


async def run(chart, chromium):
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=chromium)
        try:
            for width, height, theme in [(320, 568, 'dark'), (375, 667, 'light'), (390, 844, 'light'), (1280, 900, 'dark')]:
                await verify(browser, width, height, theme, chart)
        finally:
            await browser.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chart-js', type=Path)
    parser.add_argument('--chromium', help='Use an installed Chromium executable')
    args = parser.parse_args()
    if args.chart_js:
        chart = args.chart_js.read_bytes()
    else:
        with urlopen(CHART_URL, timeout=20) as response:
            chart = response.read()
    asyncio.run(run(chart, args.chromium))
