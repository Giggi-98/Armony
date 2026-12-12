#!/usr/bin/env node
'use strict';

// Guardrail empirico UI per Armony (contratto grafico ShadeTube 1:1).
// Verifica tutte le viste principali su desktop (Nocturne scuro + Carta chiaro + 1280x800 + Icon Rail)
// e sanity check mobile (390x844), fallendo con exit != 0 su errori JS, overflow o font fuori scala.
// Uso: node deploy/ui-check.mjs [--shots /percorso/cartella]

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PW_PATH = '/home/gigi/Gest/node_modules/playwright';
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = '/home/gigi/Gest/ms-playwright';
}
const { chromium } = require(PW_PATH);

const ROOT = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT, '.env');
const BASE_URL = process.env.ARMONY_TEST_URL || 'http://localhost:8080';

let shotsDir = '';
const si = process.argv.indexOf('--shots');
if (si >= 0 && process.argv[si + 1]) {
  shotsDir = path.resolve(process.argv[si + 1]);
  fs.mkdirSync(shotsDir, { recursive: true });
}

function readEnv() {
  const out = {};
  if (!fs.existsSync(ENV_PATH)) return out;
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

const ROUTES = [
  'home', 'cerca', 'libreria', 'libreria/artisti', 'libreria/album', 'preferiti',
  'scarica', 'radio', 'statistiche', 'jam', 'amici', 'ytm', 'fonti', 'rete', 'federazione',
  'impostazioni/catalogo', 'impostazioni/connessioni', 'impostazioni/riproduzione',
  'impostazioni/audio', 'impostazioni/aspetto', 'impostazioni/scorciatoie',
  'impostazioni/filtri', 'impostazioni/info', 'impostazioni/admin'
];

(async () => {
  const env = readEnv();
  const user = env.NAVIDROME_ADMIN_USER;
  const pass = env.NAVIDROME_ADMIN_PASS;
  const session = env.ARMONY_TOKEN;
  if (!user || !pass || !session) {
    console.error('Mancano NAVIDROME_ADMIN_USER/NAVIDROME_ADMIN_PASS/ARMONY_TOKEN in .env');
    process.exit(2);
  }
  const salt = 'uicheck12345';
  const tok = crypto.createHash('md5').update(pass + salt).digest('hex');

  const browser = await chromium.launch();
  const failures = [];
  const pageErrors = [];

  async function runSuite(label, { width, height, colorScheme, routes, afterCheck }) {
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme });
    await ctx.addInitScript(({ user, tok, salt, session, base }) => {
      localStorage.setItem('armony:servers', JSON.stringify([{
        id: 'dev1', name: 'Sviluppo', url: base, user, tok, salt, armony: true, session
      }]));
      localStorage.setItem('armony:active', JSON.stringify('dev1'));
    }, { user, tok, salt, session, base: BASE_URL });

    const p = await ctx.newPage();
    p.on('pageerror', e => pageErrors.push(`${label}: ${e.message}`));

    for (const r of routes) {
      await p.goto(`${BASE_URL}/#/${r}`, { waitUntil: 'domcontentloaded' });
      await p.waitForTimeout(1600);
      if (afterCheck) await afterCheck(p, r);

      const res = await p.evaluate(({ route, isDesktop }) => {
        const errs = [];
        const vw = window.innerWidth;
        if (document.documentElement.scrollWidth > vw + 2) {
          errs.push(`overflow orizzontale pagina (${document.documentElement.scrollWidth} > ${vw})`);
        }
        const view = document.querySelector('#view');
        if (view && view.scrollWidth > view.clientWidth + 2) {
          errs.push(`overflow orizzontale #view (${view.scrollWidth} > ${view.clientWidth})`);
        }

        for (const h1 of document.querySelectorAll('#view h1')) {
          const fs = parseFloat(getComputedStyle(h1).fontSize);
          if (h1.classList.contains('phero-title')) {
            if (fs > 66) errs.push(`.phero-title troppo grande: ${fs.toFixed(1)}px`);
          } else if (fs > 48) {
            errs.push(`h1 troppo grande: ${fs.toFixed(1)}px`);
          }
        }
        for (const h2 of document.querySelectorAll('#view h2')) {
          const fs = parseFloat(getComputedStyle(h2).fontSize);
          if (fs > 22 && !h2.closest('.wr-body')) errs.push(`h2 troppo grande: ${fs.toFixed(1)}px`);
        }
        for (const h3 of document.querySelectorAll('#view h3')) {
          const fs = parseFloat(getComputedStyle(h3).fontSize);
          if (fs > 18.5) errs.push(`h3 troppo grande: ${fs.toFixed(1)}px`);
        }

        if (isDesktop) {
          const activeNav = document.querySelectorAll('#nav a.on').length;
          if (activeNav > 1) errs.push(`più di 1 voce attiva in #nav (${activeNav})`);

          const sidePl = document.querySelector('#sidePl');
          if (!sidePl || !sidePl.querySelector('a')) errs.push('#sidePl vuoto');

          const bell = document.querySelector('#hBell');
          if (bell && getComputedStyle(bell).position === 'static') errs.push('#hBell ha position:static (.nbadge finisce fuori posto)');
        }

        if (route === 'impostazioni/admin') {
          const pane = document.querySelector('#view .sw-pane.on');
          if (!pane || pane.dataset.pane !== 'server') errs.push(`impostazioni/admin ha aperto "${pane?.dataset.pane || 'nessuno'}" invece di "server"`);
        }

        if (route === 'impostazioni/connessioni') {
          const card = document.querySelector('.conn-card');
          if (card) {
            const cr = card.getBoundingClientRect();
            for (const inp of card.querySelectorAll('input:not([hidden]), select, button')) {
              const r = inp.getBoundingClientRect();
              if (r.width === 0 || r.height === 0) continue;
              if (r.right > cr.right + 2) errs.push(`controllo tagliato in Connessioni (${inp.id || inp.tagName})`);
            }
          }
        }

        if (route === 'fonti') {
          const dupes = [...document.querySelectorAll('#view a, #view button')].filter(el => /Importa da Spotify o YouTube/i.test(el.textContent || '')).length;
          if (dupes > 1) errs.push(`pulsanti duplicati in vFonti (${dupes})`);
        }

        return errs;
      }, { route: r, isDesktop: width >= 861 });

      for (const e of res) failures.push(`[${label} #/${r}] ${e}`);
      if (shotsDir) {
        const fname = `${label}_${r.replace(/[^a-z0-9_-]/gi, '_')}.png`;
        await p.screenshot({ path: path.join(shotsDir, fname) });
      }
    }
    await ctx.close();
  }

  // 1. Desktop Dark 1440x900 (tutte le viste + detail album + rail + ricerca attiva)
  await runSuite('dark1440', {
    width: 1440,
    height: 900,
    colorScheme: 'dark',
    routes: ROUTES,
    afterCheck: async (p, r) => {
      if (r === 'cerca') {
        await p.fill('#q', 'linkin').catch(() => {});
        await p.waitForTimeout(1600);
      }
    }
  });

  // 2. Detail album + Icon Rail (Ctrl+B)
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    await ctx.addInitScript(({ user, tok, salt, session, base }) => {
      localStorage.setItem('armony:servers', JSON.stringify([{
        id: 'dev1', name: 'Sviluppo', url: base, user, tok, salt, armony: true, session
      }]));
      localStorage.setItem('armony:active', JSON.stringify('dev1'));
    }, { user, tok, salt, session, base: BASE_URL });
    const p = await ctx.newPage();
    p.on('pageerror', e => pageErrors.push(`detail: ${e.message}`));
    await p.goto(`${BASE_URL}/#/home`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1800);
    const alb = p.locator('[data-act="album"]').first();
    if (await alb.count()) {
      await alb.click();
      await p.waitForTimeout(1600);
      if (shotsDir) await p.screenshot({ path: path.join(shotsDir, 'dark1440_detail_album.png') });
      const fs = await p.locator('.phero-title').evaluate(el => parseFloat(getComputedStyle(el).fontSize)).catch(() => 0);
      if (fs > 66) failures.push(`[detail_album] .phero-title troppo grande: ${fs}px`);
    }
    await p.goto(`${BASE_URL}/#/home`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1400);
    await p.click('#sideFold').catch(() => {});
    await p.waitForTimeout(400);
    const railOn = await p.evaluate(() => document.documentElement.dataset.rail === 'on');
    if (!railOn) failures.push('[rail] Ctrl+B / #sideFold non attiva data-rail="on"');
    const railFootHidden = await p.evaluate(() => {
      const lbl = document.querySelector('.side-set .lbl');
      return lbl ? getComputedStyle(lbl).display === 'none' : false;
    });
    if (!railFootHidden) failures.push('[rail] .side-set .lbl resta visibile in Icon Rail');
    if (shotsDir) await p.screenshot({ path: path.join(shotsDir, 'dark1440_rail.png') });
    await ctx.close();
  }

  // 3. Desktop Light 1440x900 + Desktop 1280x800
  await runSuite('light1440', {
    width: 1440, height: 900, colorScheme: 'light',
    routes: ['home', 'libreria', 'impostazioni/aspetto', 'impostazioni/connessioni']
  });
  await runSuite('dark1280', {
    width: 1280, height: 800, colorScheme: 'dark',
    routes: ['home', 'cerca', 'libreria', 'impostazioni/connessioni', 'radio']
  });

  // 4. Mobile 390x844 sanity check
  await runSuite('mob390', {
    width: 390, height: 844, colorScheme: 'dark',
    routes: ['home', 'cerca', 'libreria', 'impostazioni/connessioni']
  });

  await browser.close();

  if (pageErrors.length) {
    console.error('PAGE ERRORS:');
    for (const e of [...new Set(pageErrors)]) console.error(' -', e);
  }
  if (failures.length) {
    console.error('UI FAILURES:');
    for (const f of failures) console.error(' -', f);
  }
  if (pageErrors.length || failures.length) process.exit(1);
  console.log('UI CHECK OK: tutte le viste desktop (dark/light, 1440/1280, rail) e mobile 390x844 superate.');
})();
