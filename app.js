/* ═══════════════════════════════════════════════════════════════
   LinkedIn Analytics Dashboard V2 — app.js
   100% client-side — no data leaves the browser
   4-tab architecture: Bilan, Matrice, Entonnoir, Laboratoire
   ═══════════════════════════════════════════════════════════════ */

'use strict';

/* ─── Config ────────────────────────────────────────────────── */
const DEFAULT_DROPBOX_URL = 'https://www.dropbox.com/scl/fi/7o46j9pe859l3i4xlbqws/BDD-Stats-LinkedIn.xlsx?rlkey=qhww9jiegen7lo8qime9pf53k&st=qwb10pmw&dl=0';

/* ─── State ─────────────────────────────────────────────────── */
const state = {
  rawData: [],
  filteredData: [],
  filename: '',
  subscriberData: [],  /* [{ date, abonnes }] — feuille "Abonnés" du fichier Excel */

  /* Filters */
  filters: { theme: '', media: '', humain: '', pays: '', dateFrom: null, dateTo: null },

  /* Active tab */
  activeTab: 'bilan',

  /* Leaderboard table */
  searchQuery: '',
  sortCol: 'ratio',
  sortDir: 'desc',
  page: 1,
  pageSize: 20,

  /* Engagement stacked mode */
  stackedMode: 'theme',

  /* Abonnés : barres du graphique combiné en gain absolu ou en croissance % */
  aboDeltaMode: 'abs',     // 'abs' | 'pct'

  /* Heatmap metric */
  heatmapMetric: 'engagement',
  heatmapJHMetric: 'impressions',
  overviewAll: false,
  geoSort: { col: 'n', dir: 'desc' },
  geoMapMetric: 'ratio',
  geoMapArea: 'monde',

  /* Comparaison tab: selected years */
  compareYears: [],

  /* Comparaison Thèmes tab: selected themes */
  compareThemes: [],

  /* Années tab: mode toggle */
  statsMode: 'bilan',      // 'bilan' | 'evolution'

  /* Thèmes tab: mode toggle + selected theme for analyse */
  themeMode:  'overview',  // 'overview' | 'analyse' | 'compare' | 'geo'

  /* Niveau de détail : 'essentielle' masque les analyses détaillées (.is-detail) */
  viewLevel: 'essentielle', // 'essentielle' | 'complete'
  themeStats: '',          // selected theme in analyse mode

  /* Thèmes -> Analyse: Top/Flop ranking mode */
  tsTopFlopMode: 'global', // 'global' | 'normalized' | 'raw'

  /* Publications : mois du « mois en bref » (clé 'AAAA-MM', '' = le plus récent) */
  topFlopMonth: '',

  /* Laboratoire (Liste): Top/Flop ranking mode */
  labTopFlopMode: 'global', // 'global' | 'normalized' | 'raw'

  /* Bilan annuel : année analysée et regroupement du tableau « durablement » */
  annualYear: null,
  annualDim: 'theme',   // 'theme' | 'media' | 'jour' | 'creneau'

  /* Chart.js instances (keyed by canvas id) */
  charts: {},
};


/* ─── Theme toggle (light / dark / system) ─────────────────── */
function initThemeToggle() {
  const saved = localStorage.getItem('linkedin-analytics-theme');
  if (saved === 'light' || saved === 'dark') {
    document.documentElement.setAttribute('data-theme', saved);
  }
  updateThemeIcons();

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.theme-toggle');
    if (!btn) return;
    cycleTheme();
  });
}

function cycleTheme() {
  const current = document.documentElement.getAttribute('data-theme');
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

  let next;
  if (!current) {
    /* System mode → force opposite */
    next = systemDark ? 'light' : 'dark';
  } else if (current === 'dark') {
    next = 'light';
  } else {
    /* light → remove override (back to system) */
    next = systemDark ? null : 'dark';
  }

  if (next) {
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('linkedin-analytics-theme', next);
  } else {
    document.documentElement.removeAttribute('data-theme');
    localStorage.removeItem('linkedin-analytics-theme');
  }

  updateThemeIcons();

  /* Re-render active charts since Chart.js reads CSS vars at creation time */
  if (state.filteredData.length > 0) renderActiveTab();
}

function updateThemeIcons() {
  const isDark = getEffectiveTheme() === 'dark';
  document.querySelectorAll('.theme-toggle').forEach(btn => {
    /* Show sun icon in dark mode, moon icon in light mode */
    const iconName = isDark ? 'sun' : 'moon';
    btn.innerHTML = `<i data-lucide="${iconName}" aria-hidden="true"></i>`;
  });
  if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': '2' } });
}

function getEffectiveTheme() {
  const forced = document.documentElement.getAttribute('data-theme');
  if (forced) return forced;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}


/* ─── CSS variable reader ───────────────────────────────────── */
function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/* Data-viz palette (Palette Isolée — CLAUDE.md §Data-Viz v2.1)
   Uniquement pour <canvas> et pastilles de légende */
function DATA_COLORS() {
  return [
    cssVar('--color-data-1'),
    cssVar('--color-data-2'),
    cssVar('--color-data-3'),
    cssVar('--color-data-4'),
    cssVar('--color-data-5'),
    cssVar('--color-data-6'),
    cssVar('--color-data-7'),
  ];
}

/* UI/chart structural colors (grid, text, border) — toujours monochromes */
const C = {
  text:        () => cssVar('--color-text'),
  muted:       () => cssVar('--color-text-muted'),
  subtle:      () => cssVar('--color-text-subtle'),
  bg:          () => cssVar('--color-bg'),
  bgSecondary: () => cssVar('--color-bg-secondary'),
  border:      () => cssVar('--color-border'),
  borderStrong:() => cssVar('--color-border-strong'),
  dataGrid:    () => cssVar('--color-data-grid'),
};

const POINT_STYLES = ['circle', 'rect', 'triangle', 'rectRot', 'cross'];


/* ─── Shorthand DOM ──────────────────────────────────────────── */
function $(id) { return document.getElementById(id); }


/* ═══════════════════════════════════════════════════════════════
   CSV PARSING & UPLOAD
   ═══════════════════════════════════════════════════════════════ */

/* Trouve la feuille "Abonnés" dans le classeur (insensible à la casse / accents) */
function findSubscriberSheet(workbook) {
  const normalize = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const target = ['abonnes', 'abonnés', 'subscribers', 'abonne'];
  const name = workbook.SheetNames.find(n => target.includes(normalize(n)));
  return name ? workbook.Sheets[name] : null;
}

/* Parse la feuille abonnés.
   Colonnes attendues : Date | Abo Sponso | Abo Orga | Total Abo
   Rétrocompatible : si les colonnes détaillées sont absentes, tente
   de lire une colonne générique "Abonnés" pour le total. */
function parseSubscriberRows(rows) {
  if (!rows || rows.length === 0) return [];
  const norm = s => String(s).toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s_-]+/g, '');
  const header = Object.keys(rows[0]);
  const find = (...keys) => header.find(h => keys.some(k => norm(h) === k || norm(h).includes(k)));

  const colDate    = find('date');
  const colSponso  = find('abosponso', 'sponso', 'sponsorise', 'sponsored');
  const colOrga    = find('aboorga', 'orga', 'organique', 'organic');
  const colTotal   = find('totalabo', 'total', 'abonnes', 'subscribers', 'abonne', 'nb');

  if (!colDate || !colTotal) return [];

  return rows
    .map(r => ({
      date:      parseDate(r[colDate]),
      abonnes:   parseNum(r[colTotal]),
      aboSponso: colSponso ? parseNum(r[colSponso]) : null,
      aboOrga:   colOrga   ? parseNum(r[colOrga])   : null,
    }))
    .filter(r => r.date && !isNaN(r.date.getTime()) && r.abonnes > 0)
    .sort((a, b) => a.date - b.date);
}

function parseDate(val) {
  if (!val) return null;
  /* SheetJS already returns a JS Date object for Excel date cells */
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  const str = String(val).trim();
  /* DD/MM/YYYY or MM/DD/YYYY — detect by checking which part exceeds 12 */
  const dmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const a = parseInt(dmy[1]);
    const b = parseInt(dmy[2]);
    const y = parseInt(dmy[3]);
    /* If the second component is > 12 it can't be a month → format is MM/DD/YYYY */
    if (b > 12) return new Date(y, a - 1, b);
    /* Otherwise assume DD/MM/YYYY (French default) */
    return new Date(y, b - 1, a);
  }
  /* YYYY-MM-DD */
  const ymd = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymd) return new Date(parseInt(ymd[1]), parseInt(ymd[2]) - 1, parseInt(ymd[3]));
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

function parseNum(val) {
  if (val == null || val === '') return 0;
  return parseFloat(String(val).replace(/\s/g, '').replace(',', '.')) || 0;
}

function parsePct(val) {
  if (val == null || val === '') return 0;
  const str = String(val).replace(/\s/g, '');
  if (str.includes('%')) {
    // Already expressed as a percentage (e.g. "5 %" from CSV exports)
    return parseFloat(str.replace('%', '').replace(',', '.')) || 0;
  }
  // SheetJS returns Excel percentage cells as decimals (0.05 = 5%) — multiply back to %
  return (parseFloat(str.replace(',', '.')) || 0) * 100;
}

function parseHeure(val) {
  if (!val && val !== 0) return null;
  // SheetJS avec cellDates:true retourne un Date pour les cellules "time"
  if (val instanceof Date) return val.getHours(); // 0–23
  // Fraction décimale de journée (0–1) : parfois retourné par SheetJS sans cellDates
  if (typeof val === 'number') return Math.floor(val * 24) % 24;
  // Chaîne "HH:MM:SS" ou "HH:MM"
  const match = String(val).trim().match(/^(\d{1,2}):/);
  return match ? parseInt(match[1], 10) : null;
}

/**
 * Normalize column names: lowercase, trim, strip accents & special chars.
 */
function normalizeKey(key) {
  return key
    .toLowerCase()
    .trim()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function parseRows(rows) {
  if (!rows || rows.length === 0) return [];

  /* Build a mapping from normalized keys to original keys */
  const sampleRow = rows[0];
  const keyMap = {};
  Object.keys(sampleRow).forEach(k => { keyMap[normalizeKey(k)] = k; });

  const col = (name) => keyMap[normalizeKey(name)] || null;

  return rows
    .map(row => {
      const get = (name) => row[col(name)];

      const date = parseDate(get('Date'));
      if (!date) return null;

      const heure = parseHeure(get('Heure')); // 0–23, null si absent

      const impressions   = parseNum(get('Impressions'));
      const vues          = parseNum(get('Vues'));
      const reactions     = parseNum(get('Reactions') || get('Réactions'));
      const commentaires  = parseNum(get('Commentaires'));
      const republis      = parseNum(get('Republi') || get('Republications'));
      const clics         = parseNum(get('Clics'));
      const tauxClics     = parsePct(get('Taux de clics') || get('Tauxdeclics'));
      const tauxEngagement = parsePct(get("Taux d'engagement") || get('Tauxdengagement'));
      const theme         = (get('Theme') || get('Thème') || get('Thematique') || '—').trim() || '—';
      const media         = (get('Media') || get('Média') || '—').trim() || '—';
      const type          = (get('Type') || '—').trim() || '—';
      const publication   = (get('Publication') || '').trim();
      /* Colonnes facultatives : présence humaine et pays ciblés */
      const humainRaw     = String(get('Humain') || '').trim();
      const paysRaw       = String(get('Pays Cible') || get('Pays') || '').trim();

      const interactions      = reactions + commentaires + republis;
      const totalInteractions = interactions + clics;

      /* Taux d'engagement : celui de LinkedIn, lu tel quel dans le fichier.
         Il compte les clics, et chaque page tournée d'un carrousel en est un :
         il gonfle les carrousels. Le tableau de bord utilise donc partout
         l'engagement hors clics = (réactions + commentaires + republications)
         ÷ impressions ; le taux LinkedIn ne sert que de repère affiché. */
      const tauxEngagementHorsClics = impressions > 0
        ? (interactions / impressions) * 100
        : 0;

      return {
        date, heure, publication, impressions, vues,
        reactions, commentaires, republis, clics,
        tauxClics, tauxEngagement, tauxEngagementHorsClics,
        theme, media, type,
        interactions, totalInteractions,
        humainRaw, paysRaw,
        dateRaw: get('Date'),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.date - b.date);
}

function showUploadError(msg) {
  $('upload-error').hidden = false;
  $('upload-error-msg').textContent = msg;
}

function showUrlError(msg) {
  $('url-error').hidden = false;
  $('url-error-msg').textContent = msg;
}

function toDropboxDirectUrl(url) {
  const u = new URL(url.replace('www.dropbox.com', 'dl.dropboxusercontent.com'));
  u.searchParams.delete('dl');
  return u.toString();
}

async function handleUrl(url) {
  $('upload-error').hidden = true;
  $('url-error').hidden = true;
  const btn = $('url-connect-btn');
  btn.disabled = true;
  btn.textContent = 'Chargement…';

  try {
    const directUrl = toDropboxDirectUrl(url.trim());
    const response = await fetch(directUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const buffer = await response.arrayBuffer();
    const data = new Uint8Array(buffer);
    const workbook = XLSX.read(data, { type: 'array', cellDates: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    const subSheet = findSubscriberSheet(workbook);
    const subRows  = subSheet ? XLSX.utils.sheet_to_json(subSheet, { defval: '' }) : [];
    const filename = url.split('/').pop().split('?')[0] || 'dropbox-file.xlsx';
    finalizeParsedData(parseRows(rows), parseSubscriberRows(subRows), filename);
  } catch {
    showUrlError('Impossible de charger le fichier. Vérifiez que le lien est public et valide.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Connecter';
  }
}

/* ─── Présence humaine et pays ciblés (colonnes facultatives) ──
   « Humain » : Aucun, Portrait, Duo, Groupe.
   « Pays Cible » : un ou plusieurs pays séparés par « / », ou « Global »
   quand le post ne vise aucun pays. Majuscules, accents et espaces sont
   ignorés pour reconnaître un même pays (« Etats-Unis » = « États-Unis »). */
const HUMAIN_ORDER = ['Aucun', 'Portrait', 'Duo', 'Groupe'];
const ZONE_ORDER   = ['Suisse', 'Suisse + étranger', 'Étranger', 'Global'];
const HOME_COUNTRY = 'suisse';

const splitCountries = raw => String(raw || '').split('/').map(x => x.trim()).filter(Boolean);
const accentCount    = str => (str.normalize('NFD').match(/[̀-ͯ]/g) || []).length;
const capitalize     = str => str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();

function enrichPeopleAndPlaces(data) {
  /* Une seule orthographe par pays : celle qui porte le plus d'accents */
  const names = {};
  data.forEach(d => splitCountries(d.paysRaw).forEach(n => {
    const k = normalizeKey(n);
    if (!names[k] || accentCount(n) > accentCount(names[k])) names[k] = n;
  }));
  const humains = {};
  HUMAIN_ORDER.forEach(h => { humains[normalizeKey(h)] = h; });

  data.forEach(d => {
    const hk = normalizeKey(d.humainRaw || '');
    d.humain = hk ? (humains[hk] || capitalize(d.humainRaw)) : null;

    const list = splitCountries(d.paysRaw).filter(n => normalizeKey(n) !== 'global');
    const saysGlobal = splitCountries(d.paysRaw).some(n => normalizeKey(n) === 'global');
    d.pays = [...new Set(list.map(n => names[normalizeKey(n)]))];
    const home = d.pays.filter(n => normalizeKey(n) === HOME_COUNTRY).length;
    d.zone = d.pays.length === 0 ? (saysGlobal ? 'Global' : null)
           : home === d.pays.length ? 'Suisse'
           : home ? 'Suisse + étranger' : 'Étranger';
  });
  state.hasHumain = data.some(d => d.humain);
  state.hasPays   = data.some(d => d.zone);
}

/* Impressions d'un post ÷ post typique de son année, sur tout le fichier :
   permet de comparer des posts d'années où le compte n'avait pas la même taille. */
const relToYear = d => {
  const m = state.yearMedians && state.yearMedians[d.date.getFullYear()];
  return m ? d.impressions / m : 0;
};

/* « Suisse », « Espagne/Portugal », « Global » : pour les sous-titres de posts */
const placeLabel = d => d.pays && d.pays.length ? d.pays.join('/') : d.zone;

function sortByOrder(keys, order) {
  return [...keys].sort((a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || String(a).localeCompare(String(b), 'fr');
  });
}

function finalizeParsedData(data, subscriberData, filename) {
  if (data.length === 0) {
    showUploadError('Aucune ligne valide trouvée. Vérifiez le format du fichier.');
    return;
  }
  enrichPeopleAndPlaces(data);
  state.rawData = data;
  state.filteredData = [...data];
  state.yearMedians = {};
  Object.entries(groupBy(data.map(d => ({ y: d.date.getFullYear(), imp: d.impressions })), 'y'))
    .forEach(([y, list]) => { state.yearMedians[y] = median(list.map(l => l.imp)); });
  data.forEach(d => { d.ratio = relToYear(d); });
  state.subscriberData = subscriberData || [];
  state.filename = filename;
  $('upload-screen').hidden = true;
  $('dashboard-screen').hidden = false;
  initDashboard();
}

function handleFile(file) {
  $('upload-error').hidden = true;

  const name = file.name.toLowerCase();

  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        /* cellDates:true → les cellules date Excel sont converties en Date JS */
        const workbook = XLSX.read(data, { type: 'array', cellDates: true });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
        const subSheet = findSubscriberSheet(workbook);
        const subRows  = subSheet ? XLSX.utils.sheet_to_json(subSheet, { defval: '' }) : [];
        finalizeParsedData(parseRows(rows), parseSubscriberRows(subRows), file.name);
      } catch {
        showUploadError('Erreur lors de la lecture du fichier Excel.');
      }
    };
    reader.onerror = () => showUploadError('Erreur lors de la lecture du fichier.');
    reader.readAsArrayBuffer(file);
    return;
  }

  if (name.endsWith('.csv')) {
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete(results) {
        finalizeParsedData(parseRows(results.data), [], file.name);
      },
      error() {
        showUploadError('Erreur lors de la lecture du fichier CSV.');
      },
    });
    return;
  }

  showUploadError('Format non supporté. Utilisez un fichier .xlsx, .xls ou .csv.');
}


/* ═══════════════════════════════════════════════════════════════
   DASHBOARD INIT
   ═══════════════════════════════════════════════════════════════ */

function initDashboard() {
  $('nav-filename').textContent = state.filename;
  $('nav-count').textContent =
    `${state.rawData.length} publication${state.rawData.length !== 1 ? 's' : ''}`;

  populateFilter('filter-theme', 'theme', 'Tous les thèmes');
  populateFilter('filter-media', 'media', 'Tous les médias');
  populatePeoplePlaceFilters();
  populateDateRange();

  /* Event listeners */
  filterTheme.addEventListener('change', applyFilters);
  filterMedia.addEventListener('change', applyFilters);
  $('filter-humain').addEventListener('change', applyFilters);
  $('filter-pays').addEventListener('change', applyFilters);
  filterDateFrom.addEventListener('change', () => { clearQuickDateActive(); applyFilters(); });
  filterDateTo.addEventListener('change', () => { clearQuickDateActive(); applyFilters(); });
  document.querySelectorAll('.date-quick-btn').forEach(btn => {
    btn.addEventListener('click', () => applyQuickDateFilter(btn.dataset.preset));
  });
  resetFiltersBtn.addEventListener('click', resetFilters);
  $('active-filters-reset').addEventListener('click', resetFilters);

  /* Tabs */
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  $('overview-audience-link').addEventListener('click', () => switchTab('abonnes'));

  /* Vue essentielle / complète */
  initViewToggle();

  /* Visite guidée au premier chargement, une fois la page dessinée */
  setTimeout(maybeStartTour, 400);

  /* Stacked toggle */
  document.querySelectorAll('.stacked-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.stacked-toggle').forEach(b => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      state.stackedMode = btn.dataset.mode;
      renderStackedEngagement(state.filteredData);
    });
  });

  /* Abonnés — barres en gain absolu / croissance % */
  document.querySelectorAll('.abo-delta-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.abo-delta-toggle').forEach(b => {
        b.classList.toggle('is-active', b === btn);
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      state.aboDeltaMode = btn.dataset.mode;
      renderAbonnesPanel();
    });
  });

  /* Heatmap toggle */
  document.querySelectorAll('.heatmap-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.heatmap-toggle').forEach(b => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      state.heatmapMetric = btn.dataset.metric;
      renderHeatmap(state.filteredData);
    });
  });

  /* Historique — vue Bilan de l'année / Évolution sur plusieurs années */
  document.querySelectorAll('.sy-mode-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      state.statsMode = btn.dataset.mode;
      renderStatsPanel(state.filteredData);
    });
  });


  /* Contenus — mode toggle (Tous les sujets / Un thème / Deux thèmes).
     Limité à la barre de Thèmes : les boutons d'Années portent aussi la classe
     ct-mode-toggle pour le style, et passer Années en Comparaison basculait
     Thèmes en Comparaison par la même occasion. */
  document.querySelectorAll('#ct-mode-bar .ct-mode-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      state.themeMode = btn.dataset.mode;
      renderThemePanel(state.filteredData);
    });
  });

  /* Bilan annuel — année analysée et regroupement */
  $('annual-year').addEventListener('change', e => {
    state.annualYear = parseInt(e.target.value, 10);
    renderAnnuel();
  });
  document.querySelectorAll('.annual-dim-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      state.annualDim = btn.dataset.dim;
      renderAnnualMatrix(state.annualYear);
      if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': '2' } });
    });
  });

  /* Heatmap Jour × Heure toggle */
  document.querySelectorAll('.geo-map-metric').forEach(btn => btn.addEventListener('click', () => {
    state.geoMapMetric = btn.dataset.metric;
    renderGeoMap(state.filteredData.filter(d => d.zone));
  }));
  document.querySelectorAll('.geo-map-area').forEach(btn => btn.addEventListener('click', () => {
    state.geoMapArea = btn.dataset.area;
    renderGeoMap(state.filteredData.filter(d => d.zone));
  }));
  $('overview-scope-btn')?.addEventListener('click', () => {
    state.overviewAll = !state.overviewAll;
    renderActiveTab();
    if (window.lucide) lucide.createIcons();
  });

  document.querySelectorAll('.heatmap-jh-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.heatmap-jh-toggle').forEach(b => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      state.heatmapJHMetric = btn.dataset.metric;
      renderHeatmapJourHeure(state.filteredData);
    });
  });

  /* Table sort */
  document.querySelectorAll('#posts-table th.sortable').forEach(th => {
    th.addEventListener('click', () => onSort(th.dataset.col));
    th.addEventListener('keydown', (e) => { if (e.key === 'Enter') onSort(th.dataset.col); });
  });

  /* Search */
  tableSearch.addEventListener('input', debounce(() => {
    state.searchQuery = tableSearch.value;
    state.page = 1;
    renderLeaderboardTable();
  }, 250));

  clearSearchBtn.addEventListener('click', () => {
    tableSearch.value = '';
    state.searchQuery = '';
    state.page = 1;
    renderLeaderboardTable();
  });

  /* Pagination */
  $('page-prev').addEventListener('click', () => {
    if (state.page > 1) { state.page--; renderLeaderboardTable(); }
  });
  $('page-next').addEventListener('click', () => {
    state.page++;
    renderLeaderboardTable();
  });

  /* Reset dashboard */
  resetBtn.addEventListener('click', resetDashboard);

  applyFilters();
}

/* ─── Cached DOM refs ───────────────────────────────────────── */
let filterTheme, filterMedia, filterDateFrom, filterDateTo, resetFiltersBtn;
let tableSearch, tableBody, tableEmpty, tableCount, clearSearchBtn, resetBtn;

document.addEventListener('DOMContentLoaded', () => {
  initInfoPopovers();
  initGlossary();
  initTour();
  filterTheme     = $('filter-theme');
  filterMedia     = $('filter-media');
  filterDateFrom  = $('filter-date-from');
  filterDateTo    = $('filter-date-to');
  resetFiltersBtn = $('reset-filters-btn');
  tableSearch     = $('table-search');
  tableBody       = $('table-body');
  tableEmpty      = $('table-empty');
  tableCount      = $('table-count');
  clearSearchBtn  = $('clear-search-btn');
  resetBtn        = $('reset-btn');

  lucide.createIcons({ attrs: { 'stroke-width': '2' } });

  /* Theme toggle */
  initThemeToggle();

  /* URL connect */
  const urlInput      = $('url-input');
  const urlConnectBtn = $('url-connect-btn');
  if (DEFAULT_DROPBOX_URL) urlInput.value = DEFAULT_DROPBOX_URL;
  urlConnectBtn.addEventListener('click', () => {
    const url = urlInput.value.trim();
    if (url) handleUrl(url);
  });
  urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') urlConnectBtn.click();
  });

  /* Upload interactions */
  const dropZone  = $('drop-zone');
  const fileInput = $('file-input');
  const browseBtn = $('browse-btn');

  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') fileInput.click(); });
  browseBtn.addEventListener('click', (e) => { e.stopPropagation(); fileInput.click(); });

  fileInput.addEventListener('change', () => {
    if (fileInput.files.length) handleFile(fileInput.files[0]);
  });

  dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('is-dragging'); });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('is-dragging'));
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('is-dragging');
    if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
  });
});


/* ─── Filter population ─────────────────────────────────────── */
function populateFilter(selectId, dataKey, defaultLabel) {
  const select = $(selectId);
  const values = [...new Set(state.rawData.map(d => d[dataKey]).filter(v => v && v !== '—'))].sort();
  select.innerHTML = `<option value="">${defaultLabel}</option>` +
    values.map(v => `<option value="${v}">${v}</option>`).join('');
}

/* Filtres « Personnes visibles » et « Zone ou pays » : masqués si le fichier
   n'a pas les colonnes. Le filtre pays garde un post s'il cite ce pays,
   même parmi d'autres. */
function populatePeoplePlaceFilters() {
  const hum = sortByOrder([...new Set(state.rawData.map(d => d.humain).filter(Boolean))], HUMAIN_ORDER);
  $('filter-humain-group').hidden = !hum.length;
  $('filter-humain').innerHTML = '<option value="">Tous les posts</option>' +
    hum.map(h => `<option value="${escHtml(h)}">${escHtml(h)}</option>`).join('');

  const zones = sortByOrder([...new Set(state.rawData.map(d => d.zone).filter(Boolean))], ZONE_ORDER);
  const pays  = [...new Set(state.rawData.flatMap(d => d.pays || []))].sort((a, b) => a.localeCompare(b, 'fr'));
  $('filter-pays-group').hidden = !zones.length;
  $('filter-pays').innerHTML = '<option value="">Toutes les zones</option>' +
    `<optgroup label="Zones">${zones.map(z => `<option value="zone:${escHtml(z)}">${escHtml(z)}</option>`).join('')}</optgroup>` +
    `<optgroup label="Pays">${pays.map(c => `<option value="pays:${escHtml(c)}">${escHtml(c)}</option>`).join('')}</optgroup>`;
}

function matchesPlaceFilter(row, value) {
  const [kind, name] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)];
  return kind === 'zone' ? row.zone === name : (row.pays || []).includes(name);
}

function populateDateRange() {
  const dates = state.rawData.map(d => d.date).filter(Boolean);
  if (dates.length === 0) return;
  const min = new Date(Math.min(...dates));
  const max = new Date(Math.max(...dates));
  const fmt = (d) => d.toISOString().split('T')[0];
  filterDateFrom.min = fmt(min);
  filterDateFrom.max = fmt(max);
  filterDateTo.min   = fmt(min);
  filterDateTo.max   = fmt(max);
}


/* ─── Dashboard reset ───────────────────────────────────────── */
function resetDashboard() {
  Object.keys(state.charts).forEach(id => {
    if (state.charts[id]) state.charts[id].destroy();
  });

  state.rawData = [];
  state.filteredData = [];
  state.subscriberData = [];
  state.filename = '';
  state.filters = { theme: '', media: '', humain: '', pays: '', dateFrom: null, dateTo: null };
  state.activeTab = 'bilan';
  state.searchQuery = '';
  state.sortCol = 'ratio';
  state.sortDir = 'desc';
  state.page = 1;
  state.stackedMode = 'theme';
  state.heatmapMetric = 'engagement';
  state.heatmapJHMetric = 'impressions';
  state.overviewAll = false;
  state.geoSort = { col: 'n', dir: 'desc' };
  state.geoMapMetric = 'ratio';
  state.geoMapArea = 'monde';
  state.compareYears = [];
  state.compareThemes = [];
  state.themeMode  = 'overview';
  state.themeStats = '';
  state.annualYear = null;
  state.annualDim = 'theme';
  state.statsMode = 'bilan';
  state.charts = {};

  $('dashboard-screen').hidden = true;
  $('upload-screen').hidden = false;
  $('file-input').value = '';
}


/* ═══════════════════════════════════════════════════════════════
   TAB NAVIGATION
   ═══════════════════════════════════════════════════════════════ */

/* Un onglet par question. Les identifiants internes datent de l'ancienne
   organisation (bilan = Vue d'ensemble, laboratoire = Publications,
   compare-themes = Contenus, entonnoir = Réactions, statistiques = Historique). */
const TAB_META = {
  bilan:            { label: "Vue d'ensemble", title: 'Comment va mon compte ?' },
  abonnes:          { label: 'Audience',       title: 'Mon audience grandit-elle ?' },
  laboratoire:      { label: 'Publications',   title: 'Quels posts ont marché ?' },
  'compare-themes': { label: 'Contenus',       title: 'Quels sujets et formats marchent ?' },
  entonnoir:        { label: 'Réactions',      title: 'Comment les gens réagissent-ils ?' },
  calendrier:       { label: 'Calendrier',     title: 'Quand et à quel rythme publier ?' },
  statistiques:     { label: 'Historique',     title: "Que retenir de l'année ?" },
};

/* Question affichée selon le mode des onglets à plusieurs vues */
const CONTENUS_TITLES = {
  overview: 'Quels sujets et formats marchent ?',
  analyse:  'Que donne un thème en détail ?',
  compare:  'Quel thème marche le mieux ?',
  geo:      'Où mes posts marchent-ils le mieux ?',
  humains:  'Montrer des personnes, ça change quoi ?',
};
const HISTORIQUE_TITLES = {
  bilan:     "Que retenir de l'année ?",
  evolution: "Est-ce que je progresse d'année en année ?",
};

function switchTab(tabId) {
  state.activeTab = tabId;

  document.querySelectorAll('.tab-btn').forEach(btn => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active);
  });

  document.querySelectorAll('.tab-panel').forEach(panel => {
    panel.classList.toggle('is-active', panel.id === `panel-${tabId}`);
  });

  const meta = TAB_META[tabId];
  $('tab-section-label').textContent = meta.label;
  $('tab-section-title').textContent = meta.title;

  renderActiveTab();
}

function renderActiveTab() {
  const data = state.filteredData;
  switch (state.activeTab) {
    case 'bilan':       renderBilan(data); break;
    case 'calendrier':  renderCalendrier(data); break;
    case 'entonnoir':   renderEntonnoir(data); break;
    case 'laboratoire':  renderLaboratoire(data); break;
    case 'statistiques': renderStatsPanel(data); break;
    case 'compare-themes':  renderThemePanel(data);      break;
    case 'abonnes':         renderAbonnesPanel();        break;
  }
  lucide.createIcons({ attrs: { 'stroke-width': '2' } });
  updateViewHint();
}


/* ═══════════════════════════════════════════════════════════════
   VUE ESSENTIELLE / VUE COMPLÈTE
   La vue essentielle masque les analyses détaillées (nuages de points,
   radars, distributions…), marquées .is-detail dans le HTML, pour qu'un
   débutant voie d'abord les 3 ou 4 blocs indispensables de chaque onglet.
   Préférence de lecture propre à chaque navigateur : localStorage suffit.
   ═══════════════════════════════════════════════════════════════ */

const VIEW_KEY = 'linkedin-analytics-view';

function initViewToggle() {
  let saved = null;
  try { saved = localStorage.getItem(VIEW_KEY); } catch (e) { /* stockage indisponible */ }
  state.viewLevel = saved === 'complete' ? 'complete' : 'essentielle';

  const setLevel = (level) => {
    state.viewLevel = level;
    try { localStorage.setItem(VIEW_KEY, level); } catch (e) { /* stockage indisponible */ }
    applyViewLevel();
  };
  document.querySelectorAll('.view-toggle__btn').forEach(btn =>
    btn.addEventListener('click', () => setLevel(btn.dataset.view)));
  $('view-hint-btn').addEventListener('click', () => setLevel('complete'));

  applyViewLevel();
}

function applyViewLevel() {
  document.querySelector('.dashboard-main').dataset.view = state.viewLevel;
  document.querySelectorAll('.view-toggle__btn').forEach(btn => {
    const on = btn.dataset.view === state.viewLevel;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-pressed', on);
  });
  updateViewHint();
}

/* Indique combien d'analyses détaillées la vue essentielle masque dans l'onglet */
function updateViewHint() {
  const hint  = $('view-hint');
  const panel = document.querySelector('.tab-panel.is-active');
  if (!hint) return;
  const hidden = state.viewLevel === 'essentielle' && panel
    ? [...panel.querySelectorAll('.is-detail')].filter(el => !el.closest('[hidden]')).length
    : 0;
  hint.hidden = hidden === 0;
  if (hidden) {
    $('view-hint-text').textContent = hidden > 1
      ? `${hidden} analyses détaillées sont masquées dans cet onglet.`
      : '1 analyse détaillée est masquée dans cet onglet.';
  }
}


/* ═══════════════════════════════════════════════════════════════
   FILTERS
   ═══════════════════════════════════════════════════════════════ */

function applyFilters() {
  state.filters.theme = filterTheme.value;
  state.filters.media = filterMedia.value;
  state.filters.humain = $('filter-humain').value;
  state.filters.pays   = $('filter-pays').value;
  state.filters.dateFrom = filterDateFrom.value ? new Date(filterDateFrom.value) : null;
  state.filters.dateTo   = filterDateTo.value   ? new Date(filterDateTo.value + 'T23:59:59') : null;

  state.filteredData = state.rawData.filter(row => {
    if (state.filters.theme && row.theme !== state.filters.theme) return false;
    if (state.filters.media && row.media !== state.filters.media) return false;
    if (state.filters.humain && row.humain !== state.filters.humain) return false;
    if (state.filters.pays && !matchesPlaceFilter(row, state.filters.pays)) return false;
    if (state.filters.dateFrom && row.date < state.filters.dateFrom) return false;
    if (state.filters.dateTo && row.date > state.filters.dateTo) return false;
    return true;
  });

  const countText = `${state.filteredData.length} publication${state.filteredData.length !== 1 ? 's' : ''}`;
  $('nav-count').textContent = countText;
  $('sidebar-count').textContent = countText;

  state.page = 1;
  renderActiveFilters();
  renderActiveTab();
}

function hasActiveFilter() {
  const f = state.filters;
  return !!(f.theme || f.media || f.humain || f.pays || f.dateFrom || f.dateTo);
}

/* Rappelle les filtres en tête de chaque onglet : sans ce rappel, on oublie
   vite qu'un filtre posé dans la barre latérale change tous les chiffres. */
function renderActiveFilters() {
  const bar = $('active-filters');
  if (!bar) return;
  bar.hidden = !hasActiveFilter();
  if (bar.hidden) return;

  const f = state.filters;
  const chips = [];
  if (f.dateFrom && f.dateTo) chips.push(`Période : ${formatDisplayDate(f.dateFrom)} → ${formatDisplayDate(f.dateTo)}`);
  else if (f.dateFrom)        chips.push(`Depuis le ${formatDisplayDate(f.dateFrom)}`);
  else if (f.dateTo)          chips.push(`Jusqu'au ${formatDisplayDate(f.dateTo)}`);
  if (f.theme) chips.push(`Thème : ${f.theme}`);
  if (f.media) chips.push(`Format : ${f.media}`);
  if (f.humain) chips.push(`Personnes : ${f.humain}`);
  if (f.pays) chips.push(`${f.pays.startsWith('zone:') ? 'Zone' : 'Pays'} : ${f.pays.slice(f.pays.indexOf(':') + 1)}`);

  $('active-filters-list').innerHTML = chips
    .map(c => `<span class="badge badge--neutral">${escHtml(c)}</span>`).join('');
  $('active-filters-count').textContent =
    `${postsLabel(state.filteredData.length)} sur ${fmt(state.rawData.length)}`;
}

/* ── Repère « vs ta normale » ──
   Quand un filtre est actif, compare le chiffre de la sélection au même
   indicateur sur tout l'historique. Sans filtre, la sélection est la normale :
   le repère est masqué. Le mot accompagne toujours la couleur. */
function setNormBadge(id, value, normal, { higherIsBetter = true, what = '' } = {}) {
  const el = $(id);
  if (!el) return;
  if (!hasActiveFilter() || !normal || !isFinite(value)) { el.hidden = true; return; }
  el.hidden = false;
  const suffix = what ? ` (${what})` : '';
  const diff = ((value - normal) / Math.abs(normal)) * 100;
  if (Math.abs(diff) <= 5) {
    el.innerHTML = `<span class="ts-kpi-delta ts-kpi-delta--neutral">≈ ta normale${suffix}</span>`;
    return;
  }
  const up   = diff > 0;
  const good = up === higherIsBetter;
  el.innerHTML = `<span class="ts-kpi-delta ts-kpi-delta--${good ? 'up' : 'down'}">` +
    `${up ? '▲ +' : '▼ −'}${fmtDec(Math.abs(diff))}\u202f% vs ta normale${suffix}</span>`;
}

function resetFilters() {
  filterTheme.value = '';
  filterMedia.value = '';
  $('filter-humain').value = '';
  $('filter-pays').value = '';
  filterDateFrom.value = '';
  filterDateTo.value = '';
  clearQuickDateActive();
  applyFilters();
}

function clearQuickDateActive() {
  document.querySelectorAll('.date-quick-btn').forEach(btn => btn.classList.remove('is-active'));
}

function applyQuickDateFilter(preset) {
  /* Use local date components to avoid UTC timezone shift (toISOString would
     convert midnight local time to the previous day in UTC+ zones). */
  const fmt = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const dates = state.rawData.map(d => d.date).filter(Boolean);
  if (dates.length === 0) return;
  const toDate   = new Date();
  const dataMin  = new Date(Math.min(...dates));
  let   fromDate = new Date(toDate);

  if (preset === '30d') {
    fromDate.setDate(fromDate.getDate() - 29);
  } else if (preset === '3m') {
    fromDate.setMonth(fromDate.getMonth() - 3);
    fromDate.setDate(fromDate.getDate() + 1);
  } else if (preset === '1y') {
    fromDate.setFullYear(fromDate.getFullYear() - 1);
    fromDate.setDate(fromDate.getDate() + 1);
  }

  if (fromDate < dataMin) fromDate = dataMin;

  filterDateFrom.value = fmt(fromDate);
  filterDateTo.value   = fmt(toDate);

  clearQuickDateActive();
  document.querySelectorAll(`.date-quick-btn[data-preset="${preset}"]`)
    .forEach(btn => btn.classList.add('is-active'));

  applyFilters();
}


/* ═══════════════════════════════════════════════════════════════
   SHARED CHART HELPERS
   ═══════════════════════════════════════════════════════════════ */

Chart.defaults.font.family = "'Geist', system-ui, sans-serif";
Chart.defaults.font.size = 12;

// Returns a scriptable pointRadius that shows only the last non-null data point
function lastPointRadius(visibleRadius = 4) {
  return (ctx) => {
    const data = ctx.dataset.data;
    let lastIdx = data.length - 1;
    while (lastIdx > 0 && (data[lastIdx] === null || data[lastIdx] === undefined)) lastIdx--;
    return ctx.dataIndex === lastIdx ? visibleRadius : 0;
  };
}

function destroyChart(id) {
  if (state.charts[id]) {
    state.charts[id].destroy();
    state.charts[id] = null;
  }
}

function tooltipBase() {
  return {
    backgroundColor:  C.bg(),
    borderColor:      C.borderStrong(),
    borderWidth:      1,
    titleColor:       C.text(),
    bodyColor:        C.muted(),
    titleFont:        { size: 12, weight: '600', family: "'Geist', system-ui, sans-serif" },
    bodyFont:         { size: 12, family: "'Geist', system-ui, sans-serif" },
    padding:          12,
    cornerRadius:     8,
    displayColors:    false,
  };
}

function buildTooltip(linesFn) {
  return {
    ...tooltipBase(),
    callbacks: {
      title:  (items) => items[0].label,
      label:  (item)  => linesFn([item])[0],
    },
  };
}

function legendSpec(position = 'top', align = 'end') {
  return {
    display: true,
    position,
    align,
    labels: {
      color:            C.muted(),
      usePointStyle:    false,
      boxWidth:         8,
      boxHeight:        8,
      borderRadius:     4,
      font:             { size: 12 },
      padding:          16,
    },
  };
}

function scaleX(opts = {}) {
  return {
    grid:   { display: false },
    border: { display: false },
    ticks:  { color: C.muted(), ...opts.ticks },
    title:  opts.title ? { display: true, color: C.muted(), font: { size: 12 }, ...opts.title } : undefined,
    ...opts.extra,
  };
}

function scaleY(opts = {}) {
  return {
    grid:   { color: C.dataGrid(), drawTicks: false },
    border: { display: false },
    ticks:  { color: C.muted(), ...opts.ticks },
    title:  opts.title ? { display: true, color: C.muted(), font: { size: 12 }, ...opts.title } : undefined,
    beginAtZero: opts.beginAtZero !== false,
    ...opts.extra,
  };
}

function scaleXValue(opts = {}) {
  return {
    grid:   { color: C.dataGrid(), drawTicks: false },
    border: { display: false },
    ticks:  { color: C.muted(), ...opts.ticks },
    beginAtZero: opts.beginAtZero !== false,
    ...opts.extra,
  };
}

function scaleYCategory(opts = {}) {
  return {
    grid:   { display: false },
    border: { display: false },
    ticks:  { color: C.muted(), ...opts.ticks },
    ...opts.extra,
  };
}

/** Average engagement from rawData (account-level reference) */
function accountAvgEngagement() {
  return state.rawData.length > 0 ? avg(state.rawData, 'tauxEngagementHorsClics') : 0;
}


/* ═══════════════════════════════════════════════════════════════
   TAB 1: LE BILAN
   ═══════════════════════════════════════════════════════════════ */

/* Sans filtre de dates, la Vue d'ensemble montre les 12 derniers mois (jusqu'au
   dernier post du fichier) : c'est la question « comment va mon compte ? ».
   Tout l'historique mélangerait des années où le compte n'avait pas la même taille. */
function overviewRange() {
  const { dateFrom, dateTo } = state.filters;
  if (dateFrom || dateTo || state.overviewAll || !state.rawData.length) return null;
  const last = state.rawData.reduce((m, d) => d.date > m ? d.date : m, state.rawData[0].date);
  const from = new Date(last.getFullYear(), last.getMonth() - 11, 1);
  return { from, to: last };
}

function renderOverviewScope() {
  const box = $('overview-scope');
  if (!box) return null;
  const { dateFrom, dateTo } = state.filters;
  const range = overviewRange();
  const monthYear = d => d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  box.hidden = !!(dateFrom || dateTo);
  if (range) {
    $('overview-scope-text').innerHTML = `Période affichée : les <strong>12 derniers mois</strong>, de ${monthYear(range.from)} à ${monthYear(range.to)}. ` +
      `Les dates de la barre latérale permettent de choisir une autre période.`;
    $('overview-scope-btn').textContent = 'Voir tout l’historique';
  } else {
    $('overview-scope-text').innerHTML = `Période affichée : <strong>tout l'historique</strong>.`;
    $('overview-scope-btn').textContent = 'Revenir aux 12 derniers mois';
  }
  return range;
}

function renderBilan(data) {
  const range = renderOverviewScope();
  const scoped = range ? data.filter(d => d.date >= range.from && d.date <= range.to) : data;
  renderTakeaways('bilan', takeawaysBilan(scoped));
  renderKPIs(scoped);
  renderOverviewAudience(scoped, range);
  renderTimelineChart(scoped);
  renderPodium(scoped);
}

/* ── Rappel de l'audience ──
   Mêmes calculs que l'onglet Audience (croissance d'un mois typique, indice de
   visibilité du dernier mois), pour que les deux onglets affichent les mêmes
   chiffres. Masqué quand le fichier n'a pas de feuille Abonnés. */
function renderOverviewAudience(postData, range) {
  const box = $('overview-audience');
  if (!box) return;
  const sub = filteredSubscriberData().filter(d => !range || (d.date >= range.from && d.date <= range.to));
  box.hidden = sub.length === 0;
  if (sub.length === 0) return;

  $('ov-abonnes').textContent = fmt(sub[sub.length - 1].abonnes);
  $('ov-audience-note').hidden = !(state.filters.theme || state.filters.media);

  const growthPct = buildMonthlyGrowthSeries(sub).filter(g => g !== null).map(g => g.pct);
  $('ov-croissance').textContent = growthPct.length ? fmtSignedPct(median(growthPct)) : '—';

  const points = buildReachRatioSeries(sub, postData).filter(r => r.ratio !== null);
  const last   = points[points.length - 1];
  $('ov-visibilite').textContent = last ? fmtPct(last.ratio) : '—';
  $('ov-visibilite-label').textContent = last
    ? `Indice de visibilité (${last.date.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' })})`
    : 'Indice de visibilité';
}

/* ═══════════════════════════════════════════════════════════════
   CALENDRIER — Quand et à quel rythme publier ?
   ═══════════════════════════════════════════════════════════════ */

function renderCalendrier(data) {
  renderTakeaways('calendrier', takeawaysCalendrier(data));
  renderCadencePortee(data);
  renderGroupPerfChart('chart-weekday', weekdayGroups(data));
  renderGroupPerfChart('chart-slots', slotGroups(data));
  renderHeatmapJourHeure(data);
}

/* ── Jour de la semaine et créneau horaire ──
   Score × du post typique (barres, vs post typique de son année) et engagement hors clics moyen (courbe) par
   groupe. Sous chaque nom : le nombre de posts, et « peu fiable » sous
   MIN_GROUP_POSTS posts (le mot accompagne la couleur atténuée). */
const TIME_SLOTS = [
  { name: 'Tôt',        short: 'Tôt',   range: 'avant 9 h',   test: h => h < 9 },
  { name: 'Matinée',    short: 'Matin', range: '9 h – 12 h',  test: h => h >= 9 && h < 12 },
  { name: 'Midi',       short: 'Midi',  range: '12 h – 14 h', test: h => h >= 12 && h < 14 },
  { name: 'Après-midi', short: 'Aprèm', range: '14 h – 18 h', test: h => h >= 14 && h < 18 },
  { name: 'Soir',       short: 'Soir',  range: 'après 18 h',  test: h => h >= 18 },
];
const hasHour = d => d.heure !== null && d.heure !== undefined;

function weekdayGroups(data) {
  return JOURS_ORDER.map(day => ({ name: JOURS_LABELS[day], full: JOURS_LONGS[day], posts: data.filter(d => d.date.getDay() === day) }));
}

function slotGroups(data) {
  const timed = data.filter(hasHour);
  return TIME_SLOTS.map(sl => ({ name: sl.name, short: sl.short, full: `${sl.name} (${sl.range})`, posts: timed.filter(d => sl.test(d.heure)) }));
}

function renderGroupPerfChart(canvasId, groups) {
  destroyChart(canvasId);
  const canvas = $(canvasId);
  if (!canvas) return;
  const [d1, d2] = DATA_COLORS();
  const rows = groups.map(g => ({
    ...g,
    n:    g.posts.length,
    thin: g.posts.length > 0 && g.posts.length < MIN_GROUP_POSTS,
    imp:  g.posts.length ? +typicalRatio(g.posts).toFixed(2) : null,
    eng:  g.posts.length ? avg(g.posts, 'tauxEngagementHorsClics') : null,
  }));
  const sub = r => r.n === 0 ? 'aucun post' : `${postsLabel(r.n)}${r.thin ? ' · peu fiable' : ''}`;
  /* Étiquettes adaptées à la largeur : sur mobile, nom court et nombre seul.
     « * » signale un groupe peu fiable (en plus de la barre pâle) : la couleur n'est pas le seul indice. */
  const tickLabels = width => {
    const per = (width - 90) / rows.length;
    return rows.map(r => [
      per < 60 && r.short ? r.short : r.name,
      (per < 75 ? String(r.n) : r.n === 0 ? 'aucun post' : postsLabel(r.n)) + (r.thin ? '*' : ''),
    ]);
  };

  state.charts[canvasId] = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: tickLabels(canvas.parentElement.clientWidth),
      datasets: [
        {
          label: 'Vs post typique (×)',
          type: 'bar',
          data: rows.map(r => r.imp),
          backgroundColor: rows.map(r => r.thin ? hexToRgba(d1, 0.35) : d1),
          borderRadius: 4,
          borderSkipped: false,
          yAxisID: 'y',
          order: 2,
        },
        {
          label: 'Engagement hors clics (%)',
          type: 'line',
          data: rows.map(r => r.eng),
          borderColor: d2,
          backgroundColor: 'transparent',
          pointBackgroundColor: d2,
          pointRadius: 3,
          pointHoverRadius: 5,
          borderWidth: 2,
          tension: 0,
          spanGaps: true,
          yAxisID: 'y1',
          order: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      onResize: (chart, size) => { chart.data.labels = tickLabels(size.width); },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: items => { const r = rows[items[0].dataIndex]; return `${r.full} · ${sub(r)}`; },
            label: ctx => {
              if (ctx.raw === null) return null;
              return ctx.dataset.yAxisID === 'y'
                ? ` Vs post typique de l'année : ${fmtX(ctx.raw)}`
                : ` Engagement hors clics : ${fmtPct(ctx.raw)}`;
            },
          },
        },
      },
      scales: {
        x:  scaleX({ ticks: { maxRotation: 0, autoSkip: false } }),
        y:  { ...scaleY({ beginAtZero: true, ticks: { callback: v => fmtX(v) } }), position: 'left' },
        y1: {
          position: 'right',
          beginAtZero: true,
          grid:   { display: false },
          border: { display: false },
          ticks:  { color: C.muted(), font: { size: 11 }, callback: v => `${fmtDec(v)} %` },
        },
      },
    },
  });
}

/* ── Cadence × portée médiane ──
   Répond à "publier plus, est-ce toucher moins ?". Les impressions totales
   montent mécaniquement avec le nombre de posts ; la médiane par publication,
   elle, ne dépend que de ce que fait un post ordinaire. Les mois sans
   publication sont conservés à zéro : un trou de cadence est une information. */
function renderCadencePortee(data) {
  destroyChart('chart-cadence-portee');
  const canvas = $('chart-cadence-portee');
  if (!canvas || data.length === 0) return;

  const byMonth = {};
  data.forEach(d => {
    const k = `${d.date.getFullYear()}-${String(d.date.getMonth() + 1).padStart(2, '0')}`;
    (byMonth[k] = byMonth[k] || []).push(d.impressions);
  });

  /* Plage continue de mois, du premier au dernier post de la période */
  const sorted = [...data].sort((a, b) => a.date - b.date);
  const cur = new Date(sorted[0].date.getFullYear(), sorted[0].date.getMonth(), 1);
  const end = new Date(sorted[sorted.length - 1].date.getFullYear(), sorted[sorted.length - 1].date.getMonth(), 1);
  const months = [];
  while (cur <= end) {
    const k = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}`;
    const imps = byMonth[k] || [];
    months.push({
      date:   new Date(cur),
      count:  imps.length,
      medImp: imps.length > 0 ? median(imps) : null,
    });
    cur.setMonth(cur.getMonth() + 1);
  }

  const periodMedian = median(data.map(d => d.impressions));
  const [d1, d2] = DATA_COLORS();

  state.charts['chart-cadence-portee'] = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: months.map(m => m.date.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' })),
      datasets: [
        {
          label: 'Publications',
          type: 'bar',
          data: months.map(m => m.count),
          backgroundColor: d1,
          borderRadius: 4,
          borderSkipped: false,
          yAxisID: 'y',
          order: 2,
        },
        {
          label: 'Impressions (post typique)',
          type: 'line',
          data: months.map(m => m.medImp),
          borderColor: d2,
          borderWidth: 2,
          backgroundColor: 'transparent',
          pointBackgroundColor: d2,
          pointRadius: 3,
          pointHoverRadius: 5,
          tension: 0,
          spanGaps: true,
          yAxisID: 'y1',
          order: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      aspectRatio: 3,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: items => items[0].label,
            label: ctx => {
              const m = months[ctx.dataIndex];
              if (ctx.dataset.yAxisID === 'y') {
                return `Publications : ${m.count}`;
              }
              return m.medImp === null ? null : `Post typique : ${fmt(m.medImp)} impressions`;
            },
          },
        },
        annotation: {
          annotations: {
            medianLine: {
              type: 'line',
              yMin: periodMedian,
              yMax: periodMedian,
              yScaleID: 'y1',
              borderColor: C.muted(),
              borderWidth: 1,
              borderDash: [6, 4],
              label: {
                display: true,
                content: `Post typique de la période : ${fmt(periodMedian)}`,
                position: 'start',
                font: { size: 11, family: "'Geist', system-ui, sans-serif" },
                color: C.muted(),
                backgroundColor: 'transparent',
              },
            },
          },
        },
      },
      scales: {
        x: scaleX({ ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 18 } }),
        y: {
          ...scaleY({ beginAtZero: true, ticks: { precision: 0 } }),
          position: 'left',
          title: { display: true, text: 'Publications', color: C.muted(), font: { size: 11 } },
        },
        y1: {
          position: 'right',
          beginAtZero: true,
          grid:   { display: false },
          border: { display: false },
          ticks:  { color: C.muted(), font: { size: 11 }, callback: v => fmtK(v) },
          title: { display: true, text: 'Impressions (post typique)', color: C.muted(), font: { size: 11 } },
        },
      },
    },
  });
}

/* ── KPIs with trend arrows ── */
function renderKPIs(data) {
  const count = data.length;
  const totalImpressions = sum(data, 'impressions');
  const medianImpressions = median(data.map(d => d.impressions));
  const avgClics = avg(data, 'tauxClics');
  const medianClics = median(data.map(d => d.tauxClics));
  /* Engagement hors clics : réactions, commentaires et republications ÷ impressions */
  const avgEngagement    = avg(data, 'tauxEngagementHorsClics');
  const medianEngagement = median(data.map(d => d.tauxEngagementHorsClics));
  const avgEngagementHorsClics = avg(data, 'tauxEngagementHorsClics');
  const totalInteractions = data.reduce((acc, d) => acc + d.totalInteractions, 0);

  setKPI('kpi-impressions', fmtK(totalImpressions));
  setKPI('kpi-clics', fmtPct(avgClics));
  setKPI('kpi-engagement', fmtPct(avgEngagement));
  setKPI('kpi-interactions', fmt(totalInteractions));

  $('kpi-posts-count').textContent = count;

  const all = state.rawData;
  setNormBadge('kpi-impressions-norm', medianImpressions, median(all.map(d => d.impressions)), { what: 'post typique' });
  setNormBadge('kpi-clics-norm', avgClics, avg(all, 'tauxClics'));
  setNormBadge('kpi-engagement-norm', avgEngagement, avg(all, 'tauxEngagementHorsClics'));
  setNormBadge('kpi-interactions-norm', count ? totalInteractions / count : 0,
    all.length ? sum(all, 'totalInteractions') / all.length : 0, { what: 'par post' });
  $('kpi-impressions-median').textContent = fmt(medianImpressions);
  $('kpi-clics-median').textContent = fmtPct(medianClics);
  $('kpi-engagement-median').textContent = fmtPct(medianEngagement);
  /* Repère : le taux de LinkedIn (clics compris), affiché en complément */
  $('kpi-engagement-horsclics').textContent = fmtPct(avg(data, 'tauxEngagement'));

  /* Trend arrows: compare first half vs second half */
  if (data.length >= 4) {
    const sorted = [...data].sort((a, b) => a.date - b.date);
    const mid = Math.floor(sorted.length / 2);
    const firstHalf = sorted.slice(0, mid);
    const secondHalf = sorted.slice(mid);

    renderTrend('kpi-impressions-trend',
      median(firstHalf.map(d => d.impressions)),
      median(secondHalf.map(d => d.impressions)));
    renderTrend('kpi-clics-trend',
      avg(firstHalf, 'tauxClics'),
      avg(secondHalf, 'tauxClics'));
    renderTrend('kpi-engagement-trend',
      avg(firstHalf, 'tauxEngagementHorsClics'),
      avg(secondHalf, 'tauxEngagementHorsClics'));
    renderTrend('kpi-interactions-trend',
      firstHalf.reduce((a, d) => a + d.totalInteractions, 0) / firstHalf.length,
      secondHalf.reduce((a, d) => a + d.totalInteractions, 0) / secondHalf.length);
  } else {
    ['kpi-impressions-trend', 'kpi-clics-trend', 'kpi-engagement-trend', 'kpi-interactions-trend']
      .forEach(id => $(id).innerHTML = '');
  }
}

function renderTrend(elementId, oldVal, newVal) {
  const el = $(elementId);
  if (!el || oldVal === 0) { if (el) el.innerHTML = ''; return; }
  const pctChange = ((newVal - oldVal) / oldVal) * 100;
  const isUp = pctChange >= 0;
  const icon = isUp ? 'trending-up' : 'trending-down';
  const cls  = isUp ? 'kpi-card__trend--up' : 'kpi-card__trend--down';
  const sign = isUp ? '+' : '';
  /* Les posts de la période sont triés par date et coupés en deux moitiés :
     la flèche compare la moitié récente à la moitié ancienne. Sans cette
     précision, "+22 %" se lit spontanément comme "vs le mois dernier". */
  el.innerHTML = `<span class="kpi-card__trend ${cls}" title="Compare la moitié la plus récente des publications de la période à la moitié la plus ancienne"><i data-lucide="${icon}"></i>${sign}${fmtDec(pctChange)}\u202f%<span class="kpi-card__trend-ref">vs 1re moitié de la période</span></span>`;
}

function setKPI(cardId, value) {
  const el = $(cardId).querySelector('.kpi-card__value');
  el.classList.remove('skeleton');
  animateCounter(el, value);
}

/* ── Counter animation — numbers count up from 0 ── */
function animateCounter(el, targetText) {
  /* Parse numeric part from formatted string like "12,5k", "3,45 %", "1 234" */
  const numMatch = targetText.match(/[\d\s,.]+/);
  if (!numMatch) { el.textContent = targetText; return; }

  const numRaw = numMatch[0];
  const numStr = numRaw.trim();
  /* L'espace avant l'unité ("56,3 k", "2,60 %") fait partie du suffixe,
     sinon il disparaît pendant l'animation puis réapparaît à la fin. */
  const prefix = targetText.slice(0, numMatch.index) + numRaw.match(/^\s*/)[0];
  const suffix = numRaw.match(/\s*$/)[0] + targetText.slice(numMatch.index + numRaw.length);

  /* Detect decimal separator (comma in fr-FR) */
  const hasDecimal = numStr.includes(',');
  const decimalPlaces = hasDecimal ? numStr.split(',')[1].replace(/\s/g, '').length : 0;
  const targetNum = parseFloat(numStr.replace(/\s/g, '').replace(',', '.'));

  if (isNaN(targetNum) || targetNum === 0) { el.textContent = targetText; return; }

  /* Respect prefers-reduced-motion */
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el.textContent = targetText;
    return;
  }

  const duration = 600; /* ms */
  const startTime = performance.now();

  function formatAnimatedNum(n) {
    if (hasDecimal) {
      return n.toFixed(decimalPlaces).replace('.', ',');
    }
    /* Replicate toLocaleString with spaces for thousands */
    return Math.round(n).toLocaleString('fr-FR');
  }

  function step(now) {
    const elapsed = now - startTime;
    const progress = Math.min(elapsed / duration, 1);
    /* Expo ease-out for snappy feel */
    const eased = 1 - Math.pow(1 - progress, 3);
    const current = targetNum * eased;

    el.textContent = prefix + formatAnimatedNum(current) + suffix;

    if (progress < 1) {
      requestAnimationFrame(step);
    } else {
      /* Ensure final value is exact */
      el.textContent = targetText;
    }
  }

  requestAnimationFrame(step);
}

/* ── Timeline: dual axis — data-1 bars / data-2 line + average reference ── */
function renderTimelineChart(data) {
  if (data.length === 0) return;

  const byMonth = {};
  data.forEach(d => {
    const key = `${d.date.getFullYear()}-${String(d.date.getMonth() + 1).padStart(2, '0')}`;
    if (!byMonth[key]) byMonth[key] = { impressions: 0, engagements: [], count: 0 };
    byMonth[key].impressions += d.impressions;
    byMonth[key].engagements.push(d.tauxEngagementHorsClics);
    byMonth[key].count++;
  });

  const sorted = Object.entries(byMonth).sort(([a], [b]) => a.localeCompare(b));
  const labels = sorted.map(([k]) => {
    const [y, m] = k.split('-');
    return new Date(parseInt(y), parseInt(m) - 1)
      .toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' });
  });
  const impressionValues = sorted.map(([, v]) => v.impressions);
  const monthCounts = sorted.map(([, v]) => v.count);
  const engagementValues = sorted.map(([, v]) =>
    +(v.engagements.reduce((a, b) => a + b, 0) / v.engagements.length).toFixed(2)
  );

  if (sorted.length > 1) {
    const [fy, fm] = sorted[0][0].split('-');
    const [ly, lm] = sorted[sorted.length - 1][0].split('-');
    const first = new Date(parseInt(fy), parseInt(fm) - 1)
      .toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' });
    const last  = new Date(parseInt(ly), parseInt(lm) - 1)
      .toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' });
    $('chart-timeline-range').textContent = `${first} → ${last}`;
  }

  const ctx = $('chart-timeline').getContext('2d');
  destroyChart('chart-timeline');

  const [d1, d2] = DATA_COLORS();
  const avgEng = accountAvgEngagement();

  state.charts['chart-timeline'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Impressions',
          type: 'bar',
          data: impressionValues,
          backgroundColor: d1,
          borderRadius: 4,
          borderSkipped: false,
          yAxisID: 'y',
          order: 2,
        },
        {
          label: 'Engagement hors clics (%)',
          type: 'line',
          data: engagementValues,
          borderColor: d2,
          borderWidth: 2,
          backgroundColor: 'transparent',
          pointBackgroundColor: d2,
          pointStyle: 'circle',
          pointRadius: lastPointRadius(),
          pointHoverRadius: 4,
          tension: 0,
          yAxisID: 'y1',
          order: 1,
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      aspectRatio: 3,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title:  (items) => `${items[0].label} · ${postsLabel(monthCounts[items[0].dataIndex])}`,
            label:  (ctx)   => ctx.dataset.label === 'Engagement (%)'
              ? `Engagement : ${fmtPct(ctx.raw)}`
              : `Impressions : ${fmt(ctx.raw)}`,
          },
        },
        annotation: {
          annotations: {
            avgLine: {
              type: 'line',
              yMin: avgEng,
              yMax: avgEng,
              yScaleID: 'y1',
              borderColor: C.muted(),
              borderWidth: 1,
              borderDash: [6, 4],
              label: {
                display: true,
                content: `Moy. ${fmtPct(avgEng)}`,
                position: 'start',
                font: { size: 11, family: "'Geist', system-ui, sans-serif" },
                color: C.muted(),
                backgroundColor: 'transparent',
              },
            },
          },
        },
      },
      scales: {
        x:  scaleX({ ticks: { maxRotation: 0, autoSkip: false } }),
        y:  { ...scaleY({ ticks: { callback: (v) => fmtK(v) } }), position: 'left' },
        y1: {
          position: 'right',
          grid:   { display: false },
          border: { display: false },
          ticks:  { color: C.muted(), callback: (v) => fmtPct(v) },
          beginAtZero: true,
        },
      },
    },
  });
}

/* ── Podium Express ── */
function renderPodium(data) {
  const top3 = [...data]
    .sort((a, b) => (b.ratio || 0) - (a.ratio || 0) || b.impressions - a.impressions)
    .slice(0, 3);

  const container = $('podium-cards');

  if (top3.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <i data-lucide="trophy" aria-hidden="true"></i>
        <p class="empty-state__title">Aucune publication</p>
        <p class="empty-state__desc">Aucune publication pour cette période.</p>
      </div>`;
    return;
  }

  const ranks     = ['1er', '2e', '3e'];
  const rankIcons = ['trophy', 'medal', 'award'];

  container.innerHTML = top3.map((post, i) => `
    <div class="podium-card ${i === 0 ? 'podium-card--gold' : ''}">
      <div class="podium-card__rank">
        <i data-lucide="${rankIcons[i]}" aria-hidden="true"></i>
        <span>${ranks[i]}</span>
      </div>
      <p class="podium-card__title" title="${escHtml(post.publication)}">
        ${escHtml(truncate(post.publication, 60))}
      </p>
      <div class="podium-card__meta">
        <span class="podium-card__date">${formatDisplayDate(post.date)}</span>
        ${post.theme !== '—' ? `<span class="badge badge--neutral">${escHtml(post.theme)}</span>` : ''}
      </div>
      <div class="podium-card__stats">
        <div class="podium-card__stat">
          <span class="podium-card__stat-value">${fmtX(post.ratio || 0)}</span>
          <span class="podium-card__stat-label">Vs typique</span>
        </div>
        <div class="podium-card__stat">
          <span class="podium-card__stat-value">${fmt(post.impressions)}</span>
          <span class="podium-card__stat-label">Impressions</span>
        </div>
        <div class="podium-card__stat">
          <span class="podium-card__stat-value">${fmtPct(post.tauxEngagementHorsClics)}</span>
          <span class="podium-card__stat-label">Hors clics</span>
        </div>
        <div class="podium-card__stat">
          <span class="podium-card__stat-value">${fmt(post.clics)}</span>
          <span class="podium-card__stat-label">Clics</span>
        </div>
      </div>
    </div>
  `).join('');
}


/* ═══════════════════════════════════════════════════════════════
   TAB 2: LA MATRICE STRATÉGIQUE
   ═══════════════════════════════════════════════════════════════ */

function renderMatrice(data) {
  renderHeatmap(data);
  renderEffortVsReward(data);
  renderTypeCompare(data);
}

/* ── Natif vs re-post ──
   Regroupe les publications par valeur de la colonne "Type".
   Portée et engagement en médiane : les deux groupes ont rarement des
   effectifs comparables, et une moyenne se laisserait emporter par un seul
   post exceptionnel du plus petit groupe. */
function renderTypeCompare(data) {
  const container = $('type-compare-container');
  if (!container) return;

  const MIN_TYPE_SAMPLES = 5;   // en deçà, médiane non fiable — cohérent avec les Top/Flop

  const typed = data.filter(d => d.type && d.type !== '—');
  const types = [...new Set(typed.map(d => d.type))];

  if (types.length < 2) {
    container.innerHTML = `
      <div class="empty-state">
        <i data-lucide="git-compare" aria-hidden="true"></i>
        <p class="empty-state__title">Comparaison indisponible</p>
        <p class="empty-state__desc">${types.length === 0
          ? 'La colonne "Type" est absente ou vide dans votre fichier.'
          : `Toutes les publications de la période portent le même type (${escHtml(types[0])}).`}</p>
      </div>`;
    if (window.lucide) lucide.createIcons();
    return;
  }

  const rows = types.map(type => {
    const group = typed.filter(d => d.type === type);
    const groupImpressions = sum(group, 'impressions');
    return {
      type,
      count:      group.length,
      share:      (group.length / typed.length) * 100,
      medImp:     median(group.map(d => d.impressions)),
      medEng:  median(group.map(d => d.tauxEngagementHorsClics)),
      reactPerK:  groupImpressions > 0 ? (sum(group, 'reactions') / groupImpressions) * 1000 : 0,
      comsPerPost: avg(group, 'commentaires'),
      thin:       group.length < MIN_TYPE_SAMPLES,
    };
  }).sort((a, b) => b.count - a.count);

  /* Meilleure valeur par colonne — mise en avant, en ignorant les groupes
     trop petits pour être comparés. */
  const solid = rows.filter(r => !r.thin);
  const best = (key) => solid.length >= 2 ? Math.max(...solid.map(r => r[key])) : null;
  const bests = {
    medImp:      best('medImp'),
    medEng:   best('medEng'),
    reactPerK:   best('reactPerK'),
    comsPerPost: best('comsPerPost'),
  };
  const mark = (row, key) =>
    (!row.thin && bests[key] !== null && row[key] === bests[key]) ? ' cell--top' : '';


  let html = `<table class="data-table" aria-label="Comparaison des publications natives et des re-posts">
    <thead>
      <tr>
        <th scope="col">Type</th>
        <th class="text-right" scope="col">Publications</th>
        <th class="text-right" scope="col">Part du volume</th>
        <th class="text-right" scope="col">Impressions (post typique)</th>
        <th class="text-right" scope="col">Engagement (post typique)</th>
        <th class="text-right" scope="col">Réactions pour 1 000 impr.</th>
        <th class="text-right" scope="col">Commentaires par post</th>
      </tr>
    </thead>
    <tbody>`;

  rows.forEach(r => {
    html += `<tr>
      <td>
        <span class="badge badge--neutral">${escHtml(r.type)}</span>
        ${r.thin ? `<i data-lucide="alert-triangle" class="tf-low-reach-icon" aria-hidden="true" title="Moins de ${MIN_TYPE_SAMPLES} publications — médiane non fiable"></i>` : ''}
      </td>
      <td class="text-right">${fmt(r.count)}</td>
      <td class="text-right">${fmtPct(r.share)}</td>
      <td class="text-right${mark(r, 'medImp')}">${fmt(r.medImp)}</td>
      <td class="text-right${mark(r, 'medEng')}">${fmtPct(r.medEng)}</td>
      <td class="text-right${mark(r, 'reactPerK')}">${fmtDec(r.reactPerK)}</td>
      <td class="text-right${mark(r, 'comsPerPost')}">${fmtDec(r.comsPerPost)}</td>
    </tr>`;
  });

  html += '</tbody></table>';

  if (rows.some(r => r.thin)) {
    html += `<p class="type-compare__note">
      <i data-lucide="alert-triangle" aria-hidden="true"></i>
      Un groupe de moins de ${MIN_TYPE_SAMPLES} publications est signalé : sa médiane n'est pas fiable.
    </p>`;
  }

  container.innerHTML = html;
  if (window.lucide) lucide.createIcons();
}

/* ── Heatmap: Theme x Media ── */
/* Sous ce nombre de posts, une case de heatmap reflète ces posts et non une
   tendance : elle est entourée de pointillés et la légende le rappelle. */
const MIN_RELIABLE_POSTS = 3;
const THIN_LEGEND = `<p class="heatmap-legend"><span class="heatmap-legend__swatch" aria-hidden="true"></span>` +
  `Pointillés : moins de ${MIN_RELIABLE_POSTS} posts, résultat peu fiable.</p>`;

function renderHeatmap(data) {
  const container = $('heatmap-container');
  let hasThin = false;
  const metric = state.heatmapMetric; // 'engagement' or 'impressions'

  const themes = [...new Set(data.map(d => d.theme))].filter(t => t !== '—').sort();
  const medias = [...new Set(data.map(d => d.media))].filter(m => m !== '—').sort();

  if (themes.length === 0 || medias.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <i data-lucide="grid-3x3" aria-hidden="true"></i>
        <p class="empty-state__title">Données insuffisantes</p>
        <p class="empty-state__desc">Il faut au moins un thème et un média identifiés.</p>
      </div>`;
    return;
  }

  /* Build matrix */
  const matrix = {};
  let globalMin = Infinity, globalMax = -Infinity;

  themes.forEach(theme => {
    matrix[theme] = {};
    medias.forEach(media => {
      const matches = data.filter(d => d.theme === theme && d.media === media);
      if (matches.length > 0) {
        const val = metric === 'engagement'
          ? avg(matches, 'tauxEngagementHorsClics')
          : typicalRatio(matches);
        matrix[theme][media] = { value: val, count: matches.length };
        if (val < globalMin) globalMin = val;
        if (val > globalMax) globalMax = val;
      } else {
        matrix[theme][media] = null;
      }
    });
  });

  const range = globalMax - globalMin || 1;
  const heatColor = cssVar('--color-data-1');

  /* Build HTML table */
  let html = `<table class="heatmap-table" aria-label="Carte de chaleur Thème × Média">
    <thead><tr><th scope="col">Thème</th>`;

  medias.forEach(m => { html += `<th scope="col">${escHtml(m)}</th>`; });
  html += '</tr></thead><tbody>';

  themes.forEach(theme => {
    html += `<tr><td scope="row">${escHtml(theme)}</td>`;
    medias.forEach(media => {
      const cell = matrix[theme][media];
      if (cell) {
        const opacity = 0.1 + ((cell.value - globalMin) / range) * 0.7;
        const bg = hexToRgba(heatColor, opacity);
        const isDark = opacity >= 0.4;
        const bgCol = cssVar('--color-bg');
        const textColor  = isDark ? bgCol : cssVar('--color-text');
        const countColor = isDark ? hexToRgba(bgCol, 0.75) : cssVar('--color-text-muted');
        const displayVal = metric === 'engagement' ? fmtPct(cell.value) : fmtX(cell.value);
        const thin = cell.count < MIN_RELIABLE_POSTS;
        if (thin) hasThin = true;
        html += `<td class="heatmap-cell--value${thin ? ' heatmap-cell--thin' : ''}" style="background:${bg};color:${textColor}"${thin ? ` title="Moins de ${MIN_RELIABLE_POSTS} posts : résultat peu fiable"` : ''}>${displayVal}<span class="heatmap-count" style="color:${countColor}">${cell.count} post${cell.count > 1 ? 's' : ''}</span></td>`;
      } else {
        html += `<td class="heatmap-cell--empty">—</td>`;
      }
    });
    html += '</tr>';
  });

  html += '</tbody></table>';
  container.innerHTML = html + (hasThin ? THIN_LEGEND : '');
}

/* ── Effort vs Reward: grouped bar ── */
function renderEffortVsReward(data) {
  if (data.length === 0) return;

  const byTheme = groupBy(data, 'theme');
  const entries = Object.entries(byTheme)
    .filter(([t]) => t !== '—')
    .map(([theme, rows]) => ({
      theme,
      volume: rows.length,
      engagement: avg(rows, 'tauxEngagementHorsClics'),
    }))
    .sort((a, b) => b.engagement - a.engagement);

  if (entries.length === 0) return;

  const labels = entries.map(e => e.theme);
  const volumes = entries.map(e => e.volume);
  const engagements = entries.map(e => +e.engagement.toFixed(2));
  const [d1, d2] = DATA_COLORS();
  const avgEng = accountAvgEngagement();

  const ctx = $('chart-effort-reward').getContext('2d');
  destroyChart('chart-effort-reward');

  state.charts['chart-effort-reward'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Volume de posts',
          data: volumes,
          backgroundColor: d1,
          borderRadius: 4,
          borderSkipped: false,
          yAxisID: 'y',
          order: 2,
        },
        {
          label: 'Engagement hors clics (%)',
          data: engagements,
          backgroundColor: d2,
          borderRadius: 4,
          borderSkipped: false,
          yAxisID: 'y1',
          order: 1,
        },
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      aspectRatio: Math.max(1.5, Math.min(3, 15 / entries.length)),
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => items[0].label,
            label: (ctx) => ctx.dataset.label.includes('Volume')
              ? `${ctx.raw} publication${ctx.raw > 1 ? 's' : ''}`
              : `Engagement : ${fmtPct(ctx.raw)}`,
          },
        },
        annotation: {
          annotations: {
            avgLine: {
              type: 'line',
              yMin: avgEng,
              yMax: avgEng,
              yScaleID: 'y1',
              borderColor: C.muted(),
              borderWidth: 1,
              borderDash: [6, 4],
              label: {
                display: true,
                content: `Moy. ${fmtPct(avgEng)}`,
                position: 'start',
                font: { size: 11, family: "'Geist', system-ui, sans-serif" },
                color: C.muted(),
                backgroundColor: 'transparent',
              },
            },
          },
        },
      },
      scales: {
        x: scaleX({ ticks: { maxRotation: 45 } }),
        y:  { ...scaleY({ ticks: { stepSize: 1, callback: (v) => v } }), position: 'left', title: { display: true, text: 'Posts', color: C.muted(), font: { size: 12 } } },
        y1: {
          position: 'right',
          grid:   { display: false },
          border: { display: false },
          ticks:  { color: C.muted(), callback: (v) => fmtPct(v) },
          beginAtZero: true,
          title:  { display: true, text: 'Engagement (%)', color: C.muted(), font: { size: 12 } },
        },
      },
    },
  });
}


/* ═══════════════════════════════════════════════════════════════
   TAB 3: L'ENTONNOIR DE L'AUDIENCE
   ═══════════════════════════════════════════════════════════════ */

function renderEntonnoir(data) {
  renderTakeaways('reactions', takeawaysReactions(data));
  renderEngagementDepth(data);
  renderFunnelChart(data);
  renderStackedEngagement(data);
}

/* ── Profondeur de l'engagement ──
   Quatre mesures qui décrivent la *nature* de l'engagement, là où le taux
   global n'en donne que l'intensité :
   - réactions pour 1 000 impressions : qualité de la portée, indépendante du
     volume publié ;
   - commentaires et republications par publication : les deux signaux les
     plus coûteux pour l'audience, donc les plus révélateurs ;
   - part des publications sans aucun commentaire : ce qu'une moyenne masque
     toujours, à savoir la proportion de posts qui ne déclenchent rien. */
function renderEngagementDepth(data) {
  const setDepthKPI = (cardId, value, sub) => {
    const card = $(cardId);
    if (!card) return;
    card.querySelector('.kpi-card__value').textContent = value;
    const subEl = $(cardId + '-sub');
    if (subEl) subEl.textContent = sub || '';
  };

  if (data.length === 0) {
    ['kpi-react-mille', 'kpi-coms-post', 'kpi-republi-post', 'kpi-zero-coms']
      .forEach(id => setDepthKPI(id, '—', ''));
    return;
  }


  /* Réactions / 1 000 impressions — agrégé sur la période (rapport de totaux),
     complété par la médiane par publication qui décrit le post typique. */
  const totalImpressions = sum(data, 'impressions');
  const totalReactions   = sum(data, 'reactions');
  const reactPerK = totalImpressions > 0 ? (totalReactions / totalImpressions) * 1000 : 0;
  const perPostReactPerK = data
    .filter(d => d.impressions > 0)
    .map(d => (d.reactions / d.impressions) * 1000);
  setDepthKPI('kpi-react-mille', fmtDec(reactPerK),
    perPostReactPerK.length > 0
      ? `Post typique : ${fmtDec(median(perPostReactPerK))}`
      : '');

  /* Commentaires par publication */
  const avgComs = avg(data, 'commentaires');
  setDepthKPI('kpi-coms-post', fmtDec(avgComs),
    `Post typique : ${fmtDec(median(data.map(d => d.commentaires)))} · ${fmt(sum(data, 'commentaires'))} au total`);

  /* Republications par publication */
  const avgRepublis = avg(data, 'republis');
  setDepthKPI('kpi-republi-post', fmtDec(avgRepublis),
    `Post typique : ${fmtDec(median(data.map(d => d.republis)))} · ${fmt(sum(data, 'republis'))} au total`);

  /* Part des publications sans aucun commentaire */
  const zeroComs = data.filter(d => d.commentaires === 0).length;
  const zeroPct  = (zeroComs / data.length) * 100;
  setDepthKPI('kpi-zero-coms', fmtPct(zeroPct),
    `${fmt(zeroComs)} publication${zeroComs > 1 ? 's' : ''} sur ${fmt(data.length)}`);

  const all = state.rawData;
  const allImpressions = sum(all, 'impressions');
  setNormBadge('kpi-react-mille-norm', reactPerK, allImpressions ? sum(all, 'reactions') / allImpressions * 1000 : 0);
  setNormBadge('kpi-coms-post-norm', avgComs, avg(all, 'commentaires'));
  setNormBadge('kpi-republi-post-norm', avgRepublis, avg(all, 'republis'));
  setNormBadge('kpi-zero-coms-norm', zeroPct,
    all.length ? all.filter(d => d.commentaires === 0).length / all.length * 100 : 0, { higherIsBetter: false });
}

/* ── Funnel ── */
function renderFunnelChart(data) {
  if (data.length === 0) return;

  const totalImpressions = sum(data, 'impressions');
  const totalClics = sum(data, 'clics');
  const totalInteractions = data.reduce((acc, d) => acc + d.interactions, 0);

  const labels = ['Impressions', 'Clics', 'Interactions'];
  const values = [totalImpressions, totalClics, totalInteractions];
  const [d1, d2, d3] = DATA_COLORS();

  const ctx = $('chart-funnel').getContext('2d');
  destroyChart('chart-funnel');

  state.charts['chart-funnel'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        data: values,
        backgroundColor: [d1, d2, d3],
        borderRadius: 6,
        borderSkipped: false,
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: true,
      aspectRatio: 2.5,
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => items[0].label,
            label: (ctx) => {
              const pct = totalImpressions > 0
                ? fmtDec((ctx.raw / totalImpressions) * 100) : '0';
              return `${fmt(ctx.raw)} (${pct} % des impressions)`;
            },
          },
        },
      },
      scales: {
        x: scaleXValue({ ticks: { callback: (v) => fmtK(v) } }),
        y: scaleYCategory(),
      },
    },
  });
}

/* ── Stacked 100% bar ── */
function renderStackedEngagement(data) {
  if (data.length === 0) return;

  let entries;
  if (state.stackedMode === 'theme') {
    const byTheme = groupBy(data, 'theme');
    entries = Object.entries(byTheme)
      .filter(([t]) => t !== '—')
      .map(([label, rows]) => ({
        label,
        reactions:    sum(rows, 'reactions'),
        commentaires: sum(rows, 'commentaires'),
        republis:     sum(rows, 'republis'),
      }))
      .filter(e => (e.reactions + e.commentaires + e.republis) > 0)
      .sort((a, b) =>
        (b.reactions + b.commentaires + b.republis) -
        (a.reactions + a.commentaires + a.republis)
      );
  } else {
    entries = [...data]
      .sort((a, b) => b.interactions - a.interactions)
      .slice(0, 15)
      .map(d => ({
        label:        truncate(d.publication, 25),
        reactions:    d.reactions,
        commentaires: d.commentaires,
        republis:     d.republis,
      }))
      .filter(e => (e.reactions + e.commentaires + e.republis) > 0);
  }

  const labels = entries.map(e => e.label);
  const totals = entries.map(e => e.reactions + e.commentaires + e.republis);
  const reactPct   = entries.map((e, i) => totals[i] > 0 ? (e.reactions    / totals[i]) * 100 : 0);
  const commentPct = entries.map((e, i) => totals[i] > 0 ? (e.commentaires / totals[i]) * 100 : 0);
  const republiPct = entries.map((e, i) => totals[i] > 0 ? (e.republis     / totals[i]) * 100 : 0);

  const [d1, d2, d3] = DATA_COLORS();
  const ctx = $('chart-stacked-engagement').getContext('2d');
  destroyChart('chart-stacked-engagement');

  state.charts['chart-stacked-engagement'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: 'Réactions',     data: reactPct,   backgroundColor: d1, borderSkipped: false },
        { label: 'Commentaires',  data: commentPct, backgroundColor: d2, borderSkipped: false },
        { label: 'Republications',data: republiPct, backgroundColor: d3, borderSkipped: false },
      ]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: true,
      aspectRatio: Math.max(1, Math.min(2.5, 15 / entries.length)),
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => items[0].label,
            label: (ctx)   => `${ctx.dataset.label} : ${fmtDec(ctx.raw)} %`,
          },
        },
      },
      scales: {
        x: { ...scaleXValue({ ticks: { callback: (v) => `${v}%` } }), max: 100, stacked: true },
        y: { ...scaleYCategory(), stacked: true },
      },
    },
  });
}


/* ═══════════════════════════════════════════════════════════════
   TAB 4: LE LABORATOIRE
   ═══════════════════════════════════════════════════════════════ */

function renderLaboratoire(data) {
  renderTakeaways('publications', takeawaysPublications(data));
  renderTopsFlops(data);
  renderLeaderboardTable();
}

/* ── Tops vs Flops ── */
function renderTopsFlops(data) {
  renderTopFlopBlock({
    containerId: 'tops-flops-container',
    posts: data,
    allData: data,
    mode: state.labTopFlopMode,
    toggleSelector: '.lab-tf-toggle',
    secondCol: { key: 'theme', label: 'Thème' },
    emptyIcon: 'flask-conical',
    onModeChange: (newMode) => {
      if (state.labTopFlopMode === newMode) return;
      state.labTopFlopMode = newMode;
      renderTopsFlops(state.filteredData);
    },
  });
  renderMonthTopFlop(data);
}

/* ── Le mois en bref (Top 3 / Flop 3 du mois) ──
   Même classement que ci-dessus, restreint aux posts du mois choisi. Les
   références de format (médianes) restent celles de toute la période : un mois
   faible ne fait pas passer un post moyen pour un succès. */
const monthKeyOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

function renderMonthTopFlop(data) {
  const cardEl = $('month-topflop-card');
  const sel    = $('month-topflop-select');
  if (!cardEl || !sel) return;

  const months = [...new Set(data.map(d => monthKeyOf(d.date)))].sort().reverse();
  cardEl.hidden = months.length === 0;
  if (!months.length) return;
  const countOf = k => data.filter(d => monthKeyOf(d.date) === k).length;
  /* Par défaut : le mois le plus récent qui compte au moins 2 posts (un classement
     à 1 post ne dit rien) ; le mois en cours reste sélectionnable. */
  if (!months.includes(state.topFlopMonth)) {
    state.topFlopMonth = months.find(k => countOf(k) >= 2) || months[0];
  }

  sel.innerHTML = months.map(k => {
    const [y, m] = k.split('-');
    const label = new Date(+y, +m - 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    return `<option value="${k}"${k === state.topFlopMonth ? ' selected' : ''}>${label} (${postsLabel(countOf(k))})</option>`;
  }).join('');
  sel.onchange = () => { state.topFlopMonth = sel.value; renderMonthTopFlop(state.filteredData); };

  renderTopFlopBlock({
    containerId: 'month-topflop',
    posts: data.filter(d => monthKeyOf(d.date) === state.topFlopMonth),
    allData: data,
    mode: state.labTopFlopMode,
    count: 3,
    toggleSelector: '.lab-tf-toggle',
    secondCol: { key: 'theme', label: 'Thème' },
    emptyIcon: 'calendar',
    onModeChange: (newMode) => {
      if (state.labTopFlopMode === newMode) return;
      state.labTopFlopMode = newMode;
      renderTopsFlops(state.filteredData);
    },
  });
}

/* ── Leaderboard Table with conditional formatting ── */
function renderLeaderboardTable() {
  const q = state.searchQuery.toLowerCase().trim();

  let data = state.filteredData.filter(row => {
    if (!q) return true;
    return (
      row.publication.toLowerCase().includes(q) ||
      row.theme.toLowerCase().includes(q) ||
      row.media.toLowerCase().includes(q)
    );
  });

  data = sortData(data, state.sortCol, state.sortDir);

  /* Compute percentile thresholds */
  const engValues   = data.map(d => d.tauxEngagementHorsClics).sort((a, b) => a - b);
  const ratioValues = data.map(d => d.ratio || 0).sort((a, b) => a - b);
  const imprValues  = data.map(d => d.impressions).sort((a, b) => a - b);
  const reactValues = data.map(d => d.reactions).sort((a, b) => a - b);
  const commValues  = data.map(d => d.commentaires).sort((a, b) => a - b);
  const repValues   = data.map(d => d.republis).sort((a, b) => a - b);
  const clicsRawValues = data.map(d => d.clics).sort((a, b) => a - b);
  const clicsValues = data.map(d => d.tauxClics).sort((a, b) => a - b);

  const p10 = (arr) => arr.length >= 10 ? arr[Math.floor(arr.length * 0.1)] : -Infinity;
  const p90 = (arr) => arr.length >= 10 ? arr[Math.floor(arr.length * 0.9)] : Infinity;

  const engP10 = p10(engValues),       engP90 = p90(engValues);
  const ratioP10 = p10(ratioValues),   ratioP90 = p90(ratioValues);
  const imprP10 = p10(imprValues),     imprP90 = p90(imprValues);
  const reactP10 = p10(reactValues),   reactP90 = p90(reactValues);
  const commP10 = p10(commValues),     commP90 = p90(commValues);
  const repP10 = p10(repValues),       repP90 = p90(repValues);
  const clicsRawP10 = p10(clicsRawValues), clicsRawP90 = p90(clicsRawValues);
  const clicsP10 = p10(clicsValues),   clicsP90 = p90(clicsValues);

  function cellClass(val, low, high) {
    if (val >= high) return 'cell--top';
    if (val <= low) return 'cell--bottom';
    return '';
  }

  /* Sort UI */
  document.querySelectorAll('#posts-table th.sortable').forEach(th => {
    th.classList.toggle('is-sorted', th.dataset.col === state.sortCol);
    th.setAttribute('aria-sort', th.dataset.col === state.sortCol
      ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
    const icon = th.querySelector('.sort-icon');
    if (icon) icon.textContent = th.dataset.col === state.sortCol
      ? (state.sortDir === 'asc' ? '↑' : '↓') : '↕';
  });

  const total = state.filteredData.length;
  tableCount.textContent = q
    ? `${data.length} / ${total} résultat${data.length !== 1 ? 's' : ''}`
    : `${total} publication${total !== 1 ? 's' : ''}`;

  tableEmpty.hidden = data.length > 0;
  const tableWrapper = tableBody.closest('.table-wrapper');
  if (tableWrapper) tableWrapper.style.display = data.length === 0 ? 'none' : '';

  /* Pagination */
  const totalPages = Math.max(1, Math.ceil(data.length / state.pageSize));
  if (state.page > totalPages) state.page = totalPages;
  const start    = (state.page - 1) * state.pageSize;
  const end      = Math.min(start + state.pageSize, data.length);
  const pageData = data.slice(start, end);

  $('pagination-info').textContent    = data.length > 0 ? `${start + 1}–${end} sur ${data.length}` : '';
  $('pagination-current').textContent = data.length > 0 ? `Page ${state.page} / ${totalPages}` : '';
  $('page-prev').disabled = state.page <= 1;
  $('page-next').disabled = state.page >= totalPages;
  $('pagination').style.display = data.length > state.pageSize ? '' : 'none';

  tableBody.innerHTML = pageData.map(row => `
    <tr>
      <td style="white-space:nowrap;font-variant-numeric:tabular-nums;font-family:var(--font-mono);font-size:13px;">
        ${formatDisplayDate(row.date)}
      </td>
      <td class="col-pub">
        <span class="pub-title" title="${escHtml(row.publication)}">
          ${escHtml(row.publication) || '<em style="color:var(--color-text-subtle)">Sans titre</em>'}
        </span>
      </td>
      <td>${row.theme !== '—' ? `<span class="badge badge--neutral">${escHtml(row.theme)}</span>` : '<span style="color:var(--color-text-subtle)">—</span>'}</td>
      <td class="text-right ${cellClass(row.impressions, imprP10, imprP90)}">${fmt(row.impressions)}</td>
      <td class="text-right ${cellClass(row.ratio || 0, ratioP10, ratioP90)}"><strong>${fmtX(row.ratio || 0)}</strong></td>
      <td class="text-right ${cellClass(row.reactions, reactP10, reactP90)}">${fmt(row.reactions)}</td>
      <td class="text-right ${cellClass(row.commentaires, commP10, commP90)}">${fmt(row.commentaires)}</td>
      <td class="text-right ${cellClass(row.republis, repP10, repP90)}">${fmt(row.republis)}</td>
      <td class="text-right ${cellClass(row.clics, clicsRawP10, clicsRawP90)}">${fmt(row.clics)}</td>
      <td class="text-right ${cellClass(row.tauxClics, clicsP10, clicsP90)}">${fmtPct(row.tauxClics)}</td>
      <td class="text-right ${cellClass(row.tauxEngagementHorsClics, engP10, engP90)}">
        <span class="engagement-pill ${engagementClass(row.tauxEngagementHorsClics)}">
          ${fmtPct(row.tauxEngagementHorsClics)}
        </span>
      </td>
      <td>${row.media !== '—' ? `<span class="badge badge--neutral">${escHtml(row.media)}</span>` : '<span style="color:var(--color-text-subtle)">—</span>'}</td>
    </tr>
  `).join('');
}


/* ═══════════════════════════════════════════════════════════════
   TABLE SORT
   ═══════════════════════════════════════════════════════════════ */

/* Pastilles d'engagement : repères relatifs à la normale du compte, et non
   seuils absolus qui ne valent que pour un compte donné. Haute = quart des
   publications le plus engageant de tout l'historique, basse = quart le moins
   engageant. Calculé sur rawData (et non sur la période filtrée) pour qu'un
   même post garde la même pastille quel que soit le filtre. */
let engagementBandsCache = { source: null, p25: 0, p75: 0 };

function engagementBands() {
  if (engagementBandsCache.source !== state.rawData) {
    const rates = state.rawData.map(d => d.tauxEngagementHorsClics).sort((a, b) => a - b);
    const at = q => rates.length ? rates[Math.min(rates.length - 1, Math.floor(rates.length * q))] : 0;
    engagementBandsCache = { source: state.rawData, p25: at(0.25), p75: at(0.75) };
  }
  return engagementBandsCache;
}

function engagementClass(pct) {
  const { p25, p75 } = engagementBands();
  if (pct >= p75) return 'engagement-pill--high';
  if (pct > p25)  return 'engagement-pill--mid';
  return 'engagement-pill--low';
}

function onSort(col) {
  if (state.sortCol === col) {
    state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    state.sortCol = col;
    state.sortDir = 'desc';
  }
  state.page = 1;
  renderLeaderboardTable();
}

function sortData(data, col, dir) {
  const mult = dir === 'asc' ? 1 : -1;
  return [...data].sort((a, b) => {
    switch (col) {
      case 'date':         return mult * (a.date - b.date);
      case 'publication':  return mult * a.publication.localeCompare(b.publication, 'fr');
      case 'impressions':   return mult * (a.impressions - b.impressions);
      case 'reactions':     return mult * (a.reactions - b.reactions);
      case 'commentaires':  return mult * (a.commentaires - b.commentaires);
      case 'republis':      return mult * (a.republis - b.republis);
      case 'clics':         return mult * (a.clics - b.clics);
      case 'tauxClics':     return mult * (a.tauxClics - b.tauxClics);
      case 'ratio':        return mult * ((a.ratio || 0) - (b.ratio || 0));
      case 'engagement':   return mult * (a.tauxEngagementHorsClics - b.tauxEngagementHorsClics);
      default:             return 0;
    }
  });
}


/* ═══════════════════════════════════════════════════════════════
   TAB 5: ANNÉES (Tendances + Comparaison)
   ═══════════════════════════════════════════════════════════════ */

/**
 * Builds a stable year→color mapping from DATA_COLORS().
 * Shared by both modes so colors are consistent across Tendances and Comparaison.
 */
function buildYearColorMap(data) {
  const allYears = [...new Set(data.filter(d => d.date).map(d => d.date.getFullYear()))].sort((a, b) => a - b);
  const colors = DATA_COLORS();
  const map = {};
  allYears.forEach((y, i) => { map[y] = colors[i % colors.length]; });
  return { allYears, yearColorMap: map };
}

/**
 * Point d'entrée de l'Historique : deux vues.
 * - Bilan de l'année : une année face à la précédente, pour préparer le bilan
 *   (ignore les filtres de la barre latérale, voir renderAnnuel).
 * - Évolution : tendances et comparaison mois par mois des années choisies.
 */
function renderStatsPanel(data) {
  renderStatsModeToggle();
  const bilan = state.statsMode === 'bilan';
  $('sy-bilan').hidden = !bilan;
  $('sy-evolution').hidden = bilan;
  $('tab-section-title').textContent = HISTORIQUE_TITLES[state.statsMode];

  if (bilan) renderAnnuel();
  else renderEvolution(data);

  if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': '2' } });
  updateViewHint();
}

function renderStatsModeToggle() {
  document.querySelectorAll('#sy-mode-bar .sy-mode-toggle').forEach(btn => {
    const active = btn.dataset.mode === state.statsMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active);
  });
}

/* Vue Évolution : les pastilles d'années filtrent toute la vue ; les
   graphiques mois par mois demandent au moins 2 années. */
function renderEvolution(data) {
  const { allYears, yearColorMap } = buildYearColorMap(data);
  if (state.compareYears.length === 0 || state.compareYears.every(y => !allYears.includes(y))) {
    state.compareYears = [...allYears];
  } else {
    state.compareYears = state.compareYears.filter(y => allYears.includes(y));
  }
  renderYearPills(allYears, yearColorMap);

  const shown = data.filter(d => state.compareYears.includes(d.date.getFullYear()));
  renderTakeaways('historique', takeawaysHistorique(shown));
  renderStatistiques(shown);
  renderComparaison(shown, yearColorMap);
}

const MONTH_LABELS = ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'];

function renderStatistiques(data) {
  renderYtdCumulChart(data);
  renderYearlyTotalChart(data);
  renderYearlyImpressionsChart(data);
  renderYearlyEngClicksChart(data);
}

function renderYtdCumulChart(data) {
  destroyChart('chart-ytd-cumul');
  if (!data.length) return;

  /* Group posts by year then by month (0-indexed) */
  const byYear = {};
  data.forEach(d => {
    if (!d.date) return;
    const y = d.date.getFullYear();
    const m = d.date.getMonth();
    if (!byYear[y]) byYear[y] = new Array(12).fill(0);
    byYear[y][m]++;
  });

  const years = Object.keys(byYear).map(Number).sort((a, b) => a - b);
  const { yearColorMap } = buildYearColorMap(data);
  const pointShapes = POINT_STYLES;

  const datasets = years.map((year, i) => {
    const counts = byYear[year];
    /* Cumulative sum month by month */
    const cumul = [];
    let acc = 0;
    for (let m = 0; m < 12; m++) {
      acc += counts[m];
      /* Only include months up to last month with data for this year */
      cumul.push(acc);
    }
    /* Trim trailing zeros beyond the last month that has data */
    let lastNonZero = 11;
    while (lastNonZero > 0 && byYear[year][lastNonZero] === 0) lastNonZero--;
    const trimmed = cumul.slice(0, lastNonZero + 1);

    const color = yearColorMap[year];
    return {
      label: String(year),
      data: trimmed,
      borderColor: color,
      backgroundColor: 'transparent',
      pointBackgroundColor: color,
      pointStyle: 'circle',
      pointRadius: lastPointRadius(),
      pointHoverRadius: 4,
      borderWidth: 2,
      tension: 0,
    };
  });

  const ctx = $('chart-ytd-cumul').getContext('2d');
  state.charts['chart-ytd-cumul'] = new Chart(ctx, {
    type: 'line',
    data: { labels: MONTH_LABELS, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => MONTH_LABELS[items[0].dataIndex],
            label: (item) => ` ${item.dataset.label} : ${item.parsed.y} publication${item.parsed.y > 1 ? 's' : ''}`,
          },
        },
      },
      scales: {
        x: scaleX({ ticks: { color: C.muted() } }),
        y: scaleY({
          beginAtZero: true,
          ticks: { color: C.muted(), stepSize: 1, precision: 0 },
        }),
      },
    },
  });
}

function renderYearlyTotalChart(data) {
  destroyChart('chart-yearly-total');
  if (!data.length) return;

  /* Count publications per year */
  const byYear = {};
  data.forEach(d => {
    if (!d.date) return;
    const y = d.date.getFullYear();
    byYear[y] = (byYear[y] || 0) + 1;
  });

  const years = Object.keys(byYear).map(Number).sort((a, b) => a - b);
  const counts = years.map(y => byYear[y]);
  const { yearColorMap } = buildYearColorMap(data);

  const ctx = $('chart-yearly-total').getContext('2d');
  state.charts['chart-yearly-total'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: years.map(String),
      datasets: [{
        label: 'Publications',
        data: counts,
        backgroundColor: years.map(y => yearColorMap[y]),
        borderRadius: 4,
        borderSkipped: false,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => items[0].label,
            label: (item) => ` ${item.parsed.y} publication${item.parsed.y > 1 ? 's' : ''}`,
          },
        },
        datalabels: undefined,
      },
      scales: {
        x: scaleX({ ticks: { color: C.muted() } }),
        y: scaleY({
          beginAtZero: true,
          ticks: {
            color: C.muted(),
            stepSize: 20,
            precision: 0,
          },
        }),
      },
      animation: {
        onComplete: function() {
          const chart = this;
          const ctx2 = chart.ctx;
          ctx2.save();
          ctx2.font = `500 12px 'Geist', system-ui, sans-serif`;
          ctx2.fillStyle = C.muted();
          ctx2.textAlign = 'center';
          ctx2.textBaseline = 'bottom';
          chart.data.datasets.forEach((dataset, i) => {
            const meta = chart.getDatasetMeta(i);
            meta.data.forEach((bar, index) => {
              const value = dataset.data[index];
              ctx2.fillText(value, bar.x, bar.y - 4);
            });
          });
          ctx2.restore();
        },
      },
    },
  });
}


function renderYearlyImpressionsChart(data) {
  destroyChart('chart-yearly-impressions');
  if (!data.length) return;

  const byYear = {};
  data.forEach(d => {
    if (!d.date) return;
    const y = d.date.getFullYear();
    if (!byYear[y]) byYear[y] = { total: 0, imps: [] };
    byYear[y].total += (d.impressions || 0);
    byYear[y].imps.push(d.impressions || 0);
  });

  const years = Object.keys(byYear).map(Number).sort((a, b) => a - b);
  const totals   = years.map(y => byYear[y].total);
  /* Post typique = médiane : un post viral ne tire pas l'année vers le haut */
  const typicals = years.map(y => Math.round(median(byYear[y].imps)));

  const [d1, d2] = DATA_COLORS();

  const ctx = $('chart-yearly-impressions').getContext('2d');
  state.charts['chart-yearly-impressions'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: years.map(String),
      datasets: [
        {
          label: 'Total impressions',
          type: 'bar',
          data: totals,
          backgroundColor: d1,
          borderRadius: 4,
          borderSkipped: false,
          yAxisID: 'y',
          order: 2,
        },
        {
          label: 'Post typique (médiane)',
          type: 'line',
          data: typicals,
          borderColor: d2,
          borderWidth: 2,
          backgroundColor: 'transparent',
          pointBackgroundColor: d2,
          pointStyle: 'circle',
          pointRadius: lastPointRadius(),
          pointHoverRadius: 4,
          tension: 0,
          yAxisID: 'y1',
          order: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => items[0].label,
            label: (item) => item.dataset.label === 'Post typique (médiane)'
              ? ` Post typique : ${fmt(item.raw)} impressions`
              : ` Total : ${fmtK(item.raw)}`,
          },
        },
      },
      scales: {
        x: scaleX({ ticks: { color: C.muted() } }),
        y: { ...scaleY({ ticks: { callback: (v) => fmtK(v) } }), position: 'left' },
        y1: {
          position: 'right',
          grid:   { display: false },
          border: { display: false },
          ticks:  { color: C.muted(), callback: (v) => fmtK(v) },
          beginAtZero: true,
        },
      },
    },
  });
}

function renderYearlyEngClicksChart(data) {
  destroyChart('chart-yearly-eng-clicks');
  if (!data.length) return;

  const byYear = {};
  data.forEach(d => {
    if (!d.date) return;
    const y = d.date.getFullYear();
    if (!byYear[y]) byYear[y] = { eng: [], clics: [] };
    if (d.tauxEngagementHorsClics != null) byYear[y].eng.push(d.tauxEngagementHorsClics);
    if (d.tauxClics     != null) byYear[y].clics.push(d.tauxClics);
  });

  const years   = Object.keys(byYear).map(Number).sort((a, b) => a - b);
  const avgEng  = years.map(y => {
    const arr = byYear[y].eng;
    return arr.length ? +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2) : 0;
  });
  const avgClics = years.map(y => {
    const arr = byYear[y].clics;
    return arr.length ? +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2) : 0;
  });

  const [d1, , d3] = DATA_COLORS();

  const ctx = $('chart-yearly-eng-clicks').getContext('2d');
  state.charts['chart-yearly-eng-clicks'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: years.map(String),
      datasets: [
        {
          label: 'Engagement hors clics',
          data: avgEng,
          backgroundColor: d1,
          borderRadius: 4,
          borderSkipped: false,
        },
        {
          label: 'Taux de clics',
          data: avgClics,
          backgroundColor: d3,
          borderRadius: 4,
          borderSkipped: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => `${items[0].label} · ${postsLabel(byYear[years[items[0].dataIndex]].eng.length)}`,
            label: (item) => ` ${item.dataset.label} : ${fmtPct(item.raw)}`,
          },
        },
      },
      scales: {
        x: scaleX({ ticks: { color: C.muted() } }),
        y: scaleY({ ticks: { callback: (v) => fmtPct(v) } }),
      },
    },
  });
}

const JOURS_LABELS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
const JOURS_ORDER  = [1, 2, 3, 4, 5, 6, 0]; // Lun–Dim (JS: 0=Dim)

function renderHeatmapJourHeure(data) {
  const container = $('heatmap-jour-heure');
  let hasThin = false;
  if (!container) return;

  const withHeure = data.filter(d => d.heure !== null && d.heure !== undefined);

  if (withHeure.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <i data-lucide="clock" aria-hidden="true"></i>
        <p class="empty-state__title">Aucune donnée horaire</p>
        <p class="empty-state__desc">La colonne "Heure" est absente ou vide dans votre fichier.</p>
      </div>`;
    if (window.lucide) lucide.createIcons();
    return;
  }

  const metric = state.heatmapJHMetric || 'impressions';
  const metricKey = metric === 'engagement' ? 'tauxEngagementHorsClics' : 'impressions';

  const matrix = {};
  let globalMin = Infinity, globalMax = -Infinity;

  JOURS_ORDER.forEach(dayIdx => {
    matrix[dayIdx] = {};
    for (let h = 0; h < 24; h++) {
      const matches = withHeure.filter(d => d.date.getDay() === dayIdx && d.heure === h);
      if (matches.length > 0) {
        const val = metricKey === 'impressions'
          ? typicalRatio(matches)
          : avg(matches, metricKey);
        matrix[dayIdx][h] = { value: val, count: matches.length };
        if (val < globalMin) globalMin = val;
        if (val > globalMax) globalMax = val;
      } else {
        matrix[dayIdx][h] = null;
      }
    }
  });

  const range = globalMax - globalMin || 1;
  const heatColor = cssVar('--color-data-1');

  let html = `<table class="heatmap-jh-table" aria-label="Heatmap jour × heure des meilleures performances">
    <thead><tr><th scope="col">Jour</th>`;
  for (let h = 0; h < 24; h++) {
    html += `<th scope="col">${h}h</th>`;
  }
  html += '</tr></thead><tbody>';

  JOURS_ORDER.forEach(dayIdx => {
    html += `<tr><td scope="row">${JOURS_LABELS[dayIdx]}</td>`;
    for (let h = 0; h < 24; h++) {
      const cell = matrix[dayIdx][h];
      if (cell) {
        const opacity = 0.08 + ((cell.value - globalMin) / range) * 0.72;
        const bg = hexToRgba(heatColor, opacity);
        const isDark = opacity >= 0.4;
        const bgCol = cssVar('--color-bg');
        const textColor  = isDark ? bgCol : cssVar('--color-text');
        const countColor = isDark ? hexToRgba(bgCol, 0.75) : cssVar('--color-text-muted');
        const displayVal = metric === 'engagement' ? fmtPct(cell.value) : fmtX(cell.value);
        const thin = cell.count < MIN_RELIABLE_POSTS;
        if (thin) hasThin = true;
        html += `<td class="heatmap-jh-cell--value${thin ? ' heatmap-cell--thin' : ''}" style="background:${bg};color:${textColor}" title="${postsLabel(cell.count)}${thin ? ' : résultat peu fiable' : ''}">`;
        html += `${escHtml(displayVal)}<span class="heatmap-jh-count" style="color:${countColor}">${cell.count}</span></td>`;
      } else {
        html += `<td class="heatmap-jh-cell--empty">—</td>`;
      }
    }
    html += '</tr>';
  });

  html += '</tbody></table>';
  container.innerHTML = html + (hasThin ? THIN_LEGEND : '');
}


/* ═══════════════════════════════════════════════════════════════
   TAB 6: COMPARAISON MULTI-ANNÉES
   ═══════════════════════════════════════════════════════════════ */

function renderComparaison(data, yearColorMap) {
  const selected = state.compareYears.slice().sort((a, b) => a - b);
  const hasEnough = selected.length >= 2;

  $('compare-content').hidden = !hasEnough;
  $('compare-empty').hidden = hasEnough;
  if (!hasEnough) return;

  const yearDataMap = {};
  selected.forEach(y => {
    yearDataMap[y] = data.filter(d => d.date && d.date.getFullYear() === y);
  });

  renderCompareKPIs(yearDataMap, selected, yearColorMap);
  renderCompareDistImpressionsChart(yearDataMap, selected, yearColorMap);
  renderCompareRadarChart(yearDataMap, selected, yearColorMap);
  renderCompareTrendChart(yearDataMap, selected, yearColorMap);
  renderCompareReachChart(yearDataMap, selected, yearColorMap);
}

function renderYearPills(allYears, yearColorMap) {
  const container = $('compare-year-pills');
  container.innerHTML = allYears.map(y => {
    const active = state.compareYears.includes(y) ? 'is-active' : '';
    const color = yearColorMap[y];
    return `<button class="year-pill ${active}" data-year="${y}" style="--pill-color:${color}" aria-pressed="${state.compareYears.includes(y)}">${y}</button>`;
  }).join('');

  container.querySelectorAll('.year-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      const y = Number(btn.dataset.year);
      const idx = state.compareYears.indexOf(y);
      if (idx >= 0) {
        state.compareYears.splice(idx, 1);
      } else {
        state.compareYears.push(y);
      }
      renderStatsPanel(state.filteredData);
    });
  });
}

function renderCompareKPIs(yearDataMap, years, yearColorMap) {
  $('compare-kpis').innerHTML = years.map(y => {
    const d = yearDataMap[y];
    const color = yearColorMap[y];
    return `
      <div class="compare-year-card">
        <div class="compare-year-card__header">
          <span class="compare-year-card__dot" style="--year-color:${color}"></span>
          <span class="compare-year-card__year">${y}</span>
        </div>
        <div class="compare-kpi-item">
          <p class="compare-kpi-item__label">Publications</p>
          <p class="compare-kpi-item__value">${fmt(d.length)}</p>
        </div>
        <div class="compare-kpi-item">
          <p class="compare-kpi-item__label">Impressions totales</p>
          <p class="compare-kpi-item__value">${fmtK(sum(d, 'impressions'))}</p>
        </div>
        <div class="compare-kpi-item">
          <p class="compare-kpi-item__label">Engagement hors clics</p>
          <p class="compare-kpi-item__value">${fmtPct(avg(d, 'tauxEngagementHorsClics'))}</p>
        </div>
        <div class="compare-kpi-item">
          <p class="compare-kpi-item__label">Taux de clics moyen</p>
          <p class="compare-kpi-item__value">${fmtPct(avg(d, 'tauxClics'))}</p>
        </div>
      </div>`;
  }).join('');
}


function renderCompareDistImpressionsChart(yearDataMap, years, yearColorMap) {
  destroyChart('chart-compare-dist-impressions');

  // One scatter dataset per year (one dot = one post)
  const scatterDatasets = years.map((y, i) => ({
    label: String(y),
    type: 'scatter',
    data: yearDataMap[y].map((post, idx) => ({
      x: i + ((idx % 9) - 4) * 0.07,  // deterministic jitter ±0.28
      y: post.impressions,
      pub: post.publication,
    })),
    backgroundColor: hexToRgba(yearColorMap[y], 0.65),
    borderColor: C.bg(),
    borderWidth: 1,
    pointRadius: 4,
    pointHoverRadius: 6,
  }));

  // Repère du post typique (médiane) : court segment horizontal par année
  const avgDatasets = years.map((y, i) => {
    const typical = median(yearDataMap[y].map(d => d.impressions));
    return {
      label: `_avg_${y}`,
      type: 'line',
      data: [{ x: i - 0.32, y: typical }, { x: i + 0.32, y: typical }],
      borderColor: yearColorMap[y],
      borderWidth: 2.5,
      borderDash: [4, 3],
      pointRadius: 0,
      showLine: true,
      tension: 0,
    };
  });

  const ctx = $('chart-compare-dist-impressions').getContext('2d');
  state.charts['chart-compare-dist-impressions'] = new Chart(ctx, {
    type: 'scatter',
    data: { datasets: [...scatterDatasets, ...avgDatasets] },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipBase(),
          filter: (item) => !item.dataset.label.startsWith('_avg_'),
          callbacks: {
            title: (items) => {
              const raw = items[0].raw;
              return raw.pub ? truncate(raw.pub, 44) : String(years[Math.round(items[0].parsed.x)]);
            },
            label: (item) => ` ${fmtK(item.parsed.y)} impressions`,
          },
        },
      },
      scales: {
        x: {
          type: 'linear',
          min: -0.7,
          max: years.length - 0.3,
          grid: { display: false },
          border: { display: false },
          ticks: {
            stepSize: 1,
            color: C.muted(),
            callback: (v) => {
              const idx = Math.round(v);
              return years[idx] !== undefined ? String(years[idx]) : '';
            },
          },
        },
        y: scaleY({
          beginAtZero: true,
          ticks: { callback: (v) => fmtK(v) },
        }),
      },
    },
  });
}

function renderCompareRadarChart(yearDataMap, years, yearColorMap) {
  destroyChart('chart-compare-radar');

  const radarMetrics = [
    { label: 'Hors clics',        getValue: (y) => avg(yearDataMap[y], 'tauxEngagementHorsClics'),                                                    fmt: fmtPct },
    { label: 'Taux de clics',     getValue: (y) => avg(yearDataMap[y], 'tauxClics'),                                                         fmt: fmtPct },
    { label: 'Impressions (post typique)', getValue: (y) => median(yearDataMap[y].map(d => d.impressions)), fmt: fmtK },
    { label: 'Interactions par post', getValue: (y) => avg(yearDataMap[y], 'interactions'),                                                      fmt: (v) => fmtDec(v) },
  ];

  // Raw values indexed as [metricIndex][yearIndex]
  const rawVals = radarMetrics.map(m => years.map(y => m.getValue(y)));

  // Normalize each metric to 0–100 (winner = 100)
  const normalized = rawVals.map(vals => {
    const maxVal = Math.max(...vals);
    return vals.map(v => maxVal > 0 ? (v / maxVal) * 100 : 0);
  });

  const datasets = years.map((y, yi) => ({
    label: String(y),
    data: radarMetrics.map((_, mi) => normalized[mi][yi]),
    backgroundColor: hexToRgba(yearColorMap[y], 0.15),
    borderColor: yearColorMap[y],
    borderWidth: 2,
    pointBackgroundColor: yearColorMap[y],
    pointRadius: 4,
    pointHoverRadius: 6,
  }));

  const ctx = $('chart-compare-radar').getContext('2d');
  state.charts['chart-compare-radar'] = new Chart(ctx, {
    type: 'radar',
    data: { labels: radarMetrics.map(m => m.label), datasets },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      aspectRatio: 2,
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => radarMetrics[items[0].dataIndex].label,
            label: (item) => {
              const raw = rawVals[item.dataIndex][item.datasetIndex];
              return ` ${years[item.datasetIndex]} : ${radarMetrics[item.dataIndex].fmt(raw)}`;
            },
          },
        },
      },
      scales: {
        r: {
          min: 0,
          max: 100,
          grid:       { color: C.dataGrid() },
          angleLines: { color: C.dataGrid() },
          ticks:      { display: false, stepSize: 25 },
          pointLabels: {
            color: C.muted(),
            font:  { size: 12, family: "'Geist', system-ui, sans-serif" },
          },
        },
      },
    },
  });
}

function renderCompareTrendChart(yearDataMap, years, yearColorMap) {
  destroyChart('chart-compare-trend');
  const datasets = years.map((y, i) => {
    const d = yearDataMap[y];
    const color = yearColorMap[y];
    const byMonth = Array.from({ length: 12 }, (_, m) => {
      const rows = d.filter(r => r.date && r.date.getMonth() === m);
      return rows.length > 0 ? avg(rows, 'tauxEngagementHorsClics') : null;
    });
    const counts = Array.from({ length: 12 }, (_, m) => d.filter(r => r.date && r.date.getMonth() === m).length);
    return {
      label: String(y),
      data: byMonth,
      counts,
      borderColor: color,
      backgroundColor: 'transparent',
      pointBackgroundColor: color,
      pointStyle: 'circle',
      pointRadius: lastPointRadius(),
      pointHoverRadius: 4,
      borderWidth: 2,
      tension: 0,
      spanGaps: true,
    };
  });

  const ctx = $('chart-compare-trend').getContext('2d');
  state.charts['chart-compare-trend'] = new Chart(ctx, {
    type: 'line',
    data: { labels: MONTH_LABELS, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => MONTH_LABELS[items[0].dataIndex],
            label: (item) => item.parsed.y !== null
              ? ` ${item.dataset.label} : ${fmtPct(item.parsed.y)} (${postsLabel(item.dataset.counts[item.dataIndex])})`
              : ` ${item.dataset.label} : —`,
          },
        },
      },
      scales: {
        x: scaleX(),
        y: scaleY({
          beginAtZero: true,
          ticks: { callback: (v) => `${fmtDec(v)} %` },
        }),
      },
    },
  });
}

/* ── Saisonnalité de la portée ──
   Impressions médianes par mois de l'année, une courbe par année.
   Un mois de salon se lit contre le même mois des autres années. Le nombre
   de publications de chaque point est gardé pour l'infobulle : un mois à
   1 ou 2 posts ne décrit que ces posts. */
function renderCompareReachChart(yearDataMap, years, yearColorMap) {
  destroyChart('chart-compare-reach');
  const canvas = $('chart-compare-reach');
  if (!canvas) return;

  const counts = {};
  const datasets = years.map(y => {
    const color = yearColorMap[y];
    counts[y] = Array(12).fill(0);
    const byMonth = Array.from({ length: 12 }, (_, m) => {
      const imps = yearDataMap[y].filter(r => r.date && r.date.getMonth() === m).map(r => r.impressions);
      counts[y][m] = imps.length;
      return imps.length > 0 ? median(imps) : null;
    });
    return {
      label: String(y),
      data: byMonth,
      borderColor: color,
      backgroundColor: 'transparent',
      pointBackgroundColor: color,
      pointStyle: 'circle',
      pointRadius: lastPointRadius(),
      pointHoverRadius: 4,
      borderWidth: 2,
      tension: 0,
      spanGaps: true,
    };
  });

  state.charts['chart-compare-reach'] = new Chart(canvas.getContext('2d'), {
    type: 'line',
    data: { labels: MONTH_LABELS, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => MONTH_LABELS[items[0].dataIndex],
            label: (item) => {
              const n = counts[item.dataset.label][item.dataIndex];
              return item.parsed.y !== null
                ? ` ${item.dataset.label} : ${fmt(item.parsed.y)} (${n} publication${n > 1 ? 's' : ''})`
                : ` ${item.dataset.label} : —`;
            },
          },
        },
      },
      scales: {
        x: scaleX(),
        y: scaleY({ beginAtZero: true, ticks: { callback: (v) => fmtK(v) } }),
      },
    },
  });
}



/* ═══════════════════════════════════════════════════════════════
   TAB 7: COMPARAISON THÈMES
   ═══════════════════════════════════════════════════════════════ */

function renderCompareThemes(data) {
  const allThemes = [...new Set(data.filter(d => d.theme && d.theme !== '—').map(d => d.theme))].sort((a, b) => a.localeCompare(b, 'fr'));

  /* Prune invalid selections */
  state.compareThemes = state.compareThemes.filter(t => allThemes.includes(t));

  /* Fixed colors: theme A = data-1, theme B = data-2 */
  const colors = DATA_COLORS();
  const themeColorMap = {};
  if (state.compareThemes[0]) themeColorMap[state.compareThemes[0]] = colors[0];
  if (state.compareThemes[1]) themeColorMap[state.compareThemes[1]] = colors[1];

  renderCTSelectors(allThemes);

  const selected = state.compareThemes.slice();
  const hasEnough = selected.length === 2;

  $('ct-content').hidden = !hasEnough;
  $('ct-empty').hidden = hasEnough;

  if (!hasEnough) return;

  const themeDataMap = {};
  selected.forEach(t => {
    themeDataMap[t] = data.filter(d => d.theme === t);
  });

  renderCTKPIs(themeDataMap, selected, themeColorMap);

  /* Delta table first */
  $('ct-delta-title').textContent = `${selected[1]} comparé à ${selected[0]}`;
  renderCTDelta(themeDataMap, selected[0], selected[1], themeColorMap);

  /* Then charts */
  renderCTPostsChart(themeDataMap, selected, themeColorMap);
  renderCTImpressionsChart(themeDataMap, selected, themeColorMap);
  renderCTPerfChart(themeDataMap, selected, themeColorMap);
  renderCTTrendChart(themeDataMap, selected, themeColorMap);
}

function renderCTSelectors(allThemes) {
  const selA = $('ct-theme-a');
  const selB = $('ct-theme-b');
  const swapBtn = $('ct-swap');

  const opts = '<option value="">— Choisir —</option>' +
    allThemes.map(t => `<option value="${escHtml(t)}">${escHtml(t)}</option>`).join('');

  selA.innerHTML = opts;
  selB.innerHTML = opts;

  /* Clone FIRST (cloneNode doesn't preserve programmatic .value) */
  const newA = selA.cloneNode(true);
  const newB = selB.cloneNode(true);
  selA.parentNode.replaceChild(newA, selA);
  selB.parentNode.replaceChild(newB, selB);

  /* Restore .value on the clones now in DOM */
  if (state.compareThemes[0] && allThemes.includes(state.compareThemes[0])) {
    newA.value = state.compareThemes[0];
  }
  if (state.compareThemes[1] && allThemes.includes(state.compareThemes[1])) {
    newB.value = state.compareThemes[1];
  }

  /* Change handler — reads state for swap detection, not DOM */
  function handleChange(changedIdx, otherIdx) {
    return (e) => {
      const newVal = e.target.value;
      const otherVal = state.compareThemes[otherIdx] || '';

      if (newVal && newVal === otherVal) {
        /* Swap: give the other dropdown the previous value of this one */
        state.compareThemes[otherIdx] = state.compareThemes[changedIdx] || '';
      }

      state.compareThemes[changedIdx] = newVal;
      state.compareThemes = state.compareThemes.filter(Boolean);
      renderCompareThemes(state.filteredData);
      updateViewHint();
    };
  }

  newA.addEventListener('change', handleChange(0, 1));
  newB.addEventListener('change', handleChange(1, 0));

  /* Swap button */
  const newSwap = swapBtn.cloneNode(true);
  swapBtn.parentNode.replaceChild(newSwap, swapBtn);
  newSwap.addEventListener('click', () => {
    state.compareThemes = [state.compareThemes[1], state.compareThemes[0]].filter(Boolean);
    renderCompareThemes(state.filteredData);
    updateViewHint();
  });
}

function renderCTKPIs(themeDataMap, themes, themeColorMap) {
  $('ct-kpis').innerHTML = themes.map(t => {
    const d = themeDataMap[t];
    const color = themeColorMap[t];
    return `
      <div class="compare-year-card">
        <div class="compare-year-card__header">
          <span class="compare-year-card__dot" style="--year-color:${color}"></span>
          <span class="compare-year-card__year">${escHtml(t)}</span>
        </div>
        <div class="compare-kpi-item">
          <p class="compare-kpi-item__label">Publications</p>
          <p class="compare-kpi-item__value">${fmt(d.length)}</p>
        </div>
        <div class="compare-kpi-item">
          <p class="compare-kpi-item__label">Impressions totales</p>
          <p class="compare-kpi-item__value">${fmtK(sum(d, 'impressions'))}</p>
        </div>
        <div class="compare-kpi-item">
          <p class="compare-kpi-item__label">Engagement hors clics</p>
          <p class="compare-kpi-item__value">${fmtPct(avg(d, 'tauxEngagementHorsClics'))}</p>
        </div>
        <div class="compare-kpi-item">
          <p class="compare-kpi-item__label">Taux de clics moyen</p>
          <p class="compare-kpi-item__value">${fmtPct(avg(d, 'tauxClics'))}</p>
        </div>
      </div>`;
  }).join('');
}

function renderCTPostsChart(themeDataMap, themes, themeColorMap) {
  destroyChart('chart-ct-posts');
  const ctx = $('chart-ct-posts').getContext('2d');
  state.charts['chart-ct-posts'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: themes,
      datasets: [{
        label: 'Publications',
        data: themes.map(t => themeDataMap[t].length),
        backgroundColor: themes.map(t => themeColorMap[t]),
        borderRadius: 4,
        borderSkipped: false,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => items[0].label,
            label: (item) => ` ${item.parsed.y} publication${item.parsed.y > 1 ? 's' : ''}`,
          },
        },
      },
      scales: {
        x: scaleX(),
        y: scaleY({ beginAtZero: true, ticks: { precision: 0 } }),
      },
    },
  });
}

function renderCTImpressionsChart(themeDataMap, themes, themeColorMap) {
  destroyChart('chart-ct-impressions');

  // One scatter dataset per theme (one dot = one post)
  const scatterDatasets = themes.map((t, i) => ({
    label: t,
    type: 'scatter',
    data: themeDataMap[t].map((post, idx) => ({
      x: i + ((idx % 9) - 4) * 0.07,  // deterministic jitter ±0.28
      y: post.impressions,
      pub: post.publication,
    })),
    backgroundColor: hexToRgba(themeColorMap[t], 0.65),
    borderColor: C.bg(),
    borderWidth: 1,
    pointRadius: 4,
    pointHoverRadius: 6,
  }));

  // Repère du post typique (médiane) : court segment horizontal par thème
  const avgDatasets = themes.map((t, i) => {
    const typical = median(themeDataMap[t].map(d => d.impressions));
    return {
      label: `_avg_${t}`,
      type: 'line',
      data: [{ x: i - 0.32, y: typical }, { x: i + 0.32, y: typical }],
      borderColor: themeColorMap[t],
      borderWidth: 2.5,
      borderDash: [4, 3],
      pointRadius: 0,
      showLine: true,
      tension: 0,
    };
  });

  const ctx = $('chart-ct-impressions').getContext('2d');
  state.charts['chart-ct-impressions'] = new Chart(ctx, {
    type: 'scatter',
    data: { datasets: [...scatterDatasets, ...avgDatasets] },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipBase(),
          filter: (item) => !item.dataset.label.startsWith('_avg_'),
          callbacks: {
            title: (items) => {
              const raw = items[0].raw;
              return raw.pub ? truncate(raw.pub, 44) : themes[Math.round(items[0].parsed.x)];
            },
            label: (item) => ` ${fmtK(item.parsed.y)} impressions`,
          },
        },
      },
      scales: {
        x: {
          type: 'linear',
          min: -0.7,
          max: themes.length - 0.3,
          grid: { display: false },
          border: { display: false },
          ticks: {
            stepSize: 1,
            color: C.muted(),
            callback: (v) => {
              const idx = Math.round(v);
              return themes[idx] !== undefined ? themes[idx] : '';
            },
          },
        },
        y: scaleY({
          beginAtZero: true,
          ticks: { callback: (v) => fmtK(v) },
        }),
      },
    },
  });
}

function renderCTPerfChart(themeDataMap, themes, themeColorMap) {
  destroyChart('chart-ct-perf');

  const radarMetrics = [
    { label: 'Hors clics',       getValue: (t) => avg(themeDataMap[t], 'tauxEngagementHorsClics'),                                                   fmt: fmtPct },
    { label: 'Taux de clics',    getValue: (t) => avg(themeDataMap[t], 'tauxClics'),                                                        fmt: fmtPct },
    { label: 'Impressions (post typique)', getValue: (t) => median(themeDataMap[t].map(d => d.impressions)), fmt: fmtK },
    { label: 'Interactions par post',getValue: (t) => avg(themeDataMap[t], 'interactions'),                                                     fmt: (v) => fmtDec(v) },
  ];

  // Raw values indexed as [metricIndex][themeIndex]
  const rawVals = radarMetrics.map(m => themes.map(t => m.getValue(t)));

  // Normalize each metric to 0–100 (winner = 100)
  const normalized = rawVals.map(vals => {
    const maxVal = Math.max(...vals);
    return vals.map(v => maxVal > 0 ? (v / maxVal) * 100 : 0);
  });

  const datasets = themes.map((t, ti) => ({
    label: t,
    data: radarMetrics.map((_, mi) => normalized[mi][ti]),
    backgroundColor: hexToRgba(themeColorMap[t], 0.15),
    borderColor: themeColorMap[t],
    borderWidth: 2,
    pointBackgroundColor: themeColorMap[t],
    pointRadius: 4,
    pointHoverRadius: 6,
  }));

  const ctx = $('chart-ct-perf').getContext('2d');
  state.charts['chart-ct-perf'] = new Chart(ctx, {
    type: 'radar',
    data: { labels: radarMetrics.map(m => m.label), datasets },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      aspectRatio: 2,
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => radarMetrics[items[0].dataIndex].label,
            label: (item) => {
              const raw = rawVals[item.dataIndex][item.datasetIndex];
              return ` ${themes[item.datasetIndex]} : ${radarMetrics[item.dataIndex].fmt(raw)}`;
            },
          },
        },
      },
      scales: {
        r: {
          min: 0,
          max: 100,
          grid:       { color: C.dataGrid() },
          angleLines: { color: C.dataGrid() },
          ticks:      { display: false, stepSize: 25 },
          pointLabels: {
            color: C.muted(),
            font:  { size: 12, family: "'Geist', system-ui, sans-serif" },
          },
        },
      },
    },
  });
}

function renderCTTrendChart(themeDataMap, themes, themeColorMap) {
  destroyChart('chart-ct-trend');
  const datasets = themes.map((t, i) => {
    const d = themeDataMap[t];
    const color = themeColorMap[t];
    const byMonth = Array.from({ length: 12 }, (_, m) => {
      const rows = d.filter(r => r.date && r.date.getMonth() === m);
      return rows.length > 0 ? avg(rows, 'tauxEngagementHorsClics') : null;
    });
    const counts = Array.from({ length: 12 }, (_, m) => d.filter(r => r.date && r.date.getMonth() === m).length);
    return {
      label: t,
      data: byMonth,
      counts,
      borderColor: color,
      backgroundColor: 'transparent',
      pointBackgroundColor: color,
      pointStyle: 'circle',
      pointRadius: lastPointRadius(),
      pointHoverRadius: 4,
      borderWidth: 2,
      tension: 0,
      spanGaps: true,
    };
  });

  const ctx = $('chart-ct-trend').getContext('2d');
  state.charts['chart-ct-trend'] = new Chart(ctx, {
    type: 'line',
    data: { labels: MONTH_LABELS, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => MONTH_LABELS[items[0].dataIndex],
            label: (item) => item.parsed.y !== null
              ? ` ${item.dataset.label} : ${fmtPct(item.parsed.y)} (${postsLabel(item.dataset.counts[item.dataIndex])})`
              : ` ${item.dataset.label} : —`,
          },
        },
      },
      scales: {
        x: scaleX(),
        y: scaleY({
          beginAtZero: true,
          ticks: { callback: (v) => `${fmtDec(v)} %` },
        }),
      },
    },
  });
}

function renderCTDelta(themeDataMap, themeA, themeB, themeColorMap) {
  const dA = themeDataMap[themeA];
  const dB = themeDataMap[themeB];
  const colorA = themeColorMap[themeA];
  const colorB = themeColorMap[themeB];

  const metrics = [
    { label: 'Publications',        valA: dA.length,                                          valB: dB.length,                                          fmtFn: fmt    },
    { label: 'Impressions totales', valA: sum(dA, 'impressions'),                              valB: sum(dB, 'impressions'),                              fmtFn: fmtK   },
    { label: 'Impressions (post typique)', valA: median(dA.map(d => d.impressions)), valB: median(dB.map(d => d.impressions)), fmtFn: fmtK },
    { label: 'Engagement hors clics', valA: avg(dA, 'tauxEngagementHorsClics'),                           valB: avg(dB, 'tauxEngagementHorsClics'),                           fmtFn: fmtPct },
    { label: 'Taux de clics moyen', valA: avg(dA, 'tauxClics'),                                valB: avg(dB, 'tauxClics'),                                fmtFn: fmtPct },
    { label: 'Actions totales',     valA: sum(dA, 'totalInteractions'),                        valB: sum(dB, 'totalInteractions'),                        fmtFn: fmt    },
  ];

  const rows = metrics.map(m => {
    /* Proportional split bar — minimum 3% per side so it's always visible */
    const total = m.valA + m.valB;
    const pctA  = total > 0 ? Math.max((m.valA / total) * 100, 3) : 50;
    const pctB  = total > 0 ? Math.max((m.valB / total) * 100, 3) : 50;

    /* Advantage badge: who wins and by how much */
    let badgeHtml;
    if (m.valA === 0 && m.valB === 0) {
      badgeHtml = `<span class="ct-adv-badge ct-adv-badge--neutral">—</span>`;
    } else if (Math.abs(m.valA - m.valB) / Math.max(Math.abs(m.valA), Math.abs(m.valB)) <= 0.005) {
      badgeHtml = `<span class="ct-adv-badge ct-adv-badge--neutral">≈ égal</span>`;
    } else if (m.valA >= m.valB) {
      const diff = m.valB === 0 ? 100 : ((m.valA - m.valB) / Math.abs(m.valB)) * 100;
      badgeHtml = `<span class="ct-adv-badge" style="color:${colorA}">A&nbsp;+${fmtDec(diff)}&thinsp;%</span>`;
    } else {
      const diff = m.valA === 0 ? 100 : ((m.valB - m.valA) / Math.abs(m.valA)) * 100;
      badgeHtml = `<span class="ct-adv-badge" style="color:${colorB}">B&nbsp;+${fmtDec(diff)}&thinsp;%</span>`;
    }

    return `<tr>
      <td class="ct-delta-metric">${escHtml(m.label)}</td>
      <td class="ct-delta-val text-right">${m.fmtFn(m.valA)}</td>
      <td class="ct-delta-split">
        <div class="ct-split-bar">
          <div class="ct-split-bar__seg" style="width:${pctA.toFixed(1)}%;background:${colorA}"></div>
          <div class="ct-split-bar__seg" style="width:${pctB.toFixed(1)}%;background:${colorB}"></div>
        </div>
      </td>
      <td class="ct-delta-val text-right">${m.fmtFn(m.valB)}</td>
      <td class="ct-delta-adv text-right">${badgeHtml}</td>
    </tr>`;
  }).join('');

  $('ct-delta-table').innerHTML = `
    <table class="data-table" style="width:100%">
      <thead>
        <tr>
          <th>Métrique</th>
          <th class="text-right">
            <span class="ct-th-theme" style="--theme-color:${colorA}"><span class="ct-th-dot"></span>${escHtml(themeA)}</span>
          </th>
          <th class="ct-delta-split-th">Répartition</th>
          <th class="text-right">
            <span class="ct-th-theme" style="--theme-color:${colorB}"><span class="ct-th-dot"></span>${escHtml(themeB)}</span>
          </th>
          <th class="text-right">Avantage</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}


/* ═══════════════════════════════════════════════════════════════
   TAB 8: ANALYSE THÈME (mode analyse du panel Thèmes)
   ═══════════════════════════════════════════════════════════════ */

/**
 * Point d'entrée — dispatche vers renderThemeStats() ou renderCompareThemes()
 * selon state.themeMode.
 */
function renderThemePanel(data) {
  $('ct-geo-btn').hidden = !state.hasPays;
  $('ct-humains-btn').hidden = !state.hasHumain;
  if (state.themeMode === 'geo' && !state.hasPays) state.themeMode = 'overview';
  if (state.themeMode === 'humains' && !state.hasHumain) state.themeMode = 'overview';
  renderTSModeToggle();

  const sections = { overview: $('ct-overview'), analyse: $('ct-analyse'), compare: $('ct-compare'), geo: $('ct-geo'), humains: $('ct-humains') };
  Object.entries(sections).forEach(([mode, el]) => { if (el) el.hidden = mode !== state.themeMode; });
  $('tab-section-title').textContent = CONTENUS_TITLES[state.themeMode];

  if (state.themeMode === 'overview')     { renderTakeaways('contenus', takeawaysContenus(data)); renderMatrice(data); }
  else if (state.themeMode === 'analyse') renderThemeStats(data);
  else if (state.themeMode === 'geo')     renderGeo(data);
  else if (state.themeMode === 'humains') renderHumains(data);
  else                                    renderCompareThemes(data);

  if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': '2' } });
  updateViewHint();
}

function renderTSModeToggle() {
  const bar = $('ct-mode-bar');
  if (!bar) return;
  bar.querySelectorAll('.ct-mode-toggle').forEach(btn => {
    const active = btn.dataset.mode === state.themeMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active);
  });
}

/* ── Orchestrateur mode Analyse ───────────────────────────── */
function renderThemeStats(data) {
  const allThemes = [...new Set(
    data.filter(d => d.theme && d.theme !== '—').map(d => d.theme)
  )].sort((a, b) => a.localeCompare(b, 'fr'));

  renderTSSelector(allThemes);

  const hasTheme = state.themeStats && allThemes.includes(state.themeStats);
  $('ts-empty').hidden   = hasTheme;
  $('ts-content').hidden = !hasTheme;

  if (!hasTheme) return;

  const posts = data.filter(d => d.theme === state.themeStats);

  renderTSKPIs(posts, data);
  renderTSTopFlopBlock(posts, data);
  renderTSScatterChart(posts);
  renderScatterReactionsChart(posts);
  renderTSHourChart(posts);
  renderTSTrendChart(posts);
  renderTSMediaChart(posts);
  renderTSTopFlop(posts);
  if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': '2' } });
}

function renderTSSelector(allThemes) {
  const sel = $('ts-theme-select');
  if (!sel) return;

  const prev = state.themeStats;
  const validPrev = allThemes.includes(prev) ? prev : '';

  sel.innerHTML = `<option value="">— Choisir un thème —</option>` +
    allThemes.map(t => `<option value="${escHtml(t)}"${t === validPrev ? ' selected' : ''}>${escHtml(t)}</option>`).join('');

  /* Bind once — remove old listeners by cloning */
  const fresh = sel.cloneNode(true);
  sel.parentNode.replaceChild(fresh, sel);
  fresh.addEventListener('change', () => {
    state.themeStats = fresh.value;
    renderThemeStats(state.filteredData);
    updateViewHint();
  });
}

/* ── KPIs ─────────────────────────────────────────────────── */
function renderTSKPIs(posts, allData) {
  const container = $('ts-kpis');
  if (!container) return;

  const globalTypImp = median(allData.map(d => d.impressions));
  const globalAvgEng = avg(allData, 'tauxEngagementHorsClics');
  const globalAvgClic= avg(allData, 'tauxClics');

  const typImp    = median(posts.map(d => d.impressions));
  const avgEng    = avg(posts, 'tauxEngagementHorsClics');
  const avgClic   = avg(posts, 'tauxClics');

  function deltaBadge(val, ref, unit = '') {
    if (!ref || ref === 0) return '';
    const diff = ((val - ref) / ref) * 100;
    const abs  = fmtDec(Math.abs(diff));
    if (diff > 5)  return `<span class="ts-kpi-delta ts-kpi-delta--up">▲ +${abs} % vs tous tes posts</span>`;
    if (diff < -5) return `<span class="ts-kpi-delta ts-kpi-delta--down">▼ −${abs} % vs tous tes posts</span>`;
    return `<span class="ts-kpi-delta ts-kpi-delta--neutral">≈ comme tous tes posts</span>`;
  }

  container.innerHTML = `
    <div class="kpi-card">
      <div class="kpi-card__header">
        <p class="kpi-card__label">Publications</p>
        <div class="kpi-card__icon"><i data-lucide="file-text" aria-hidden="true"></i></div>
      </div>
      <p class="kpi-card__value">${fmt(posts.length)}</p>
      <p class="kpi-card__sub">posts dans ce thème</p>
    </div>
    <div class="kpi-card">
      <div class="kpi-card__header">
        <p class="kpi-card__label">Impressions (post typique)</p>
        <div class="kpi-card__icon"><i data-lucide="bar-chart-2" aria-hidden="true"></i></div>
      </div>
      <p class="kpi-card__value">${fmtK(typImp)}</p>
      ${deltaBadge(typImp, globalTypImp)}
    </div>
    <div class="kpi-card">
      <div class="kpi-card__header">
        <p class="kpi-card__label">Engagement hors clics</p>
        <div class="kpi-card__icon"><i data-lucide="trending-up" aria-hidden="true"></i></div>
      </div>
      <p class="kpi-card__value">${fmtPct(avgEng)}</p>
      ${deltaBadge(avgEng, globalAvgEng)}
    </div>
    <div class="kpi-card">
      <div class="kpi-card__header">
        <p class="kpi-card__label">Taux de clics moyen</p>
        <div class="kpi-card__icon"><i data-lucide="mouse-pointer-click" aria-hidden="true"></i></div>
      </div>
      <p class="kpi-card__value">${fmtPct(avgClic)}</p>
      ${deltaBadge(avgClic, globalAvgClic)}
    </div>
  `;
}

/* ── Scatter : Impressions × Engagement ───────────────────── */
function renderTSScatterChart(posts) {
  destroyChart('chart-ts-scatter');
  const canvas = $('chart-ts-scatter');
  if (!canvas) return;

  const color = DATA_COLORS()[0];

  const scatterData = posts.map(p => ({
    x: p.impressions || 0,
    y: p.tauxEngagementHorsClics || 0,
    pub: p.publication || '',
    dateStr: p.date ? p.date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—',
  }));

  const medImp = median(posts.map(p => p.impressions || 0));
  const medEng = median(posts.map(p => p.tauxEngagementHorsClics || 0));

  const maxImp = Math.max(...posts.map(p => p.impressions || 0)) * 1.05;
  const maxEng = Math.max(...posts.map(p => p.tauxEngagementHorsClics || 0)) * 1.1;

  const ctx = canvas.getContext('2d');
  state.charts['chart-ts-scatter'] = new Chart(ctx, {
    type: 'scatter',
    data: {
      datasets: [{
        label: state.themeStats,
        data: scatterData,
        backgroundColor: hexToRgba(color, 0.7),
        borderColor: color,
        borderWidth: 1,
        pointRadius: 5,
        pointHoverRadius: 7,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => items[0].raw.dateStr,
            label: (item) => [
              ` ${fmtK(item.raw.x)} impressions  ·  ${fmtPct(item.raw.y)} engagement`,
              ` "${truncate(item.raw.pub, 60)}"`,
            ],
          },
        },
        annotation: {
          annotations: {
            lineVertical: {
              type: 'line',
              xMin: medImp,
              xMax: medImp,
              borderColor: C.border(),
              borderWidth: 1,
              borderDash: [4, 4],
            },
            lineHorizontal: {
              type: 'line',
              yMin: medEng,
              yMax: medEng,
              borderColor: C.border(),
              borderWidth: 1,
              borderDash: [4, 4],
            },
            labelViral: {
              type: 'label',
              xValue: maxImp * 0.95,
              yValue: maxEng * 0.95,
              content: ['Succès'],
              position: { x: 'end', y: 'center' },
              color: C.subtle(),
              font: { size: 12, style: 'italic' },
              textAlign: 'right',
            },
            labelNiche: {
              type: 'label',
              xValue: medImp * 0.08,
              yValue: maxEng * 0.95,
              content: ['Petit public', 'conquis'],
              position: { x: 'start', y: 'center' },
              color: C.subtle(),
              font: { size: 12, style: 'italic' },
              textAlign: 'left',
            },
            labelReach: {
              type: 'label',
              xValue: maxImp * 0.95,
              yValue: medEng * 0.1,
              content: ['Vu mais', 'peu engageant'],
              position: { x: 'end', y: 'center' },
              color: C.subtle(),
              font: { size: 12, style: 'italic' },
              textAlign: 'right',
            },
            labelFaible: {
              type: 'label',
              xValue: medImp * 0.08,
              yValue: medEng * 0.1,
              content: ['À retravailler'],
              position: { x: 'start', y: 'center' },
              color: C.subtle(),
              font: { size: 12, style: 'italic' },
              textAlign: 'left',
            },
          },
        },
      },
      scales: {
        x: {
          ...scaleX({ ticks: { callback: (v) => fmtK(v) } }),
          title: { display: true, text: 'Impressions', color: C.muted(), font: { size: 12 } },
          max: maxImp,
        },
        y: {
          ...scaleY({ ticks: { callback: (v) => `${fmtDec(v)} %` } }),
          title: { display: true, text: 'Engagement (%)', color: C.muted(), font: { size: 12 } },
          max: maxEng,
        },
      },
    },
  });
}

/* ── Scatter : Impressions × Réactions ────────────────────── */
function renderScatterReactionsChart(posts) {
  destroyChart('chart-scatter-reactions');
  const canvas = $('chart-scatter-reactions');
  if (!canvas) return;

  const color = DATA_COLORS()[1];

  const scatterData = posts.map(p => ({
    x: p.impressions || 0,
    y: p.reactions   || 0,
    pub:     p.publication || '',
    dateStr: p.date
      ? p.date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' })
      : '—',
  }));

  const medImp  = median(posts.map(p => p.impressions || 0));
  const maxImp  = Math.max(...posts.map(p => p.impressions || 0)) * 1.05;
  const maxReac = Math.max(...posts.map(p => p.reactions   || 0)) * 1.1;

  const ctx = canvas.getContext('2d');
  state.charts['chart-scatter-reactions'] = new Chart(ctx, {
    type: 'scatter',
    data: {
      datasets: [{
        label: state.themeStats,
        data: scatterData,
        backgroundColor: hexToRgba(color, 0.7),
        borderColor: color,
        borderWidth: 1,
        pointRadius: 5,
        pointHoverRadius: 7,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => items[0].raw.dateStr,
            label: (item) => [
              ` ${fmtK(item.raw.x)} impressions  ·  ${item.raw.y} réaction${item.raw.y > 1 ? 's' : ''}`,
              ` "${truncate(item.raw.pub, 60)}"`,
            ],
          },
        },
        annotation: {
          annotations: {
            lineVertical: {
              type: 'line',
              xMin: medImp,
              xMax: medImp,
              borderColor: C.border(),
              borderWidth: 1,
              borderDash: [4, 4],
            },
          },
        },
      },
      scales: {
        x: {
          ...scaleX({ ticks: { callback: (v) => fmtK(v) } }),
          title: { display: true, text: 'Impressions', color: C.muted(), font: { size: 12 } },
          max: maxImp,
        },
        y: {
          ...scaleY({ ticks: { precision: 0 } }),
          title: { display: true, text: 'Réactions', color: C.muted(), font: { size: 12 } },
          max: maxReac,
        },
      },
    },
  });
}

/* ── Bar : Meilleure heure ─────────────────────────────────── */
function renderTSHourChart(posts) {
  destroyChart('chart-ts-hour');
  const canvas   = $('chart-ts-hour');
  const fallback = $('ts-hour-fallback');

  const withHour = posts.filter(p => p.heure !== null && p.heure !== undefined);

  if (withHour.length === 0) {
    if (canvas)   canvas.hidden   = true;
    if (fallback) fallback.hidden = false;
    return;
  }
  if (canvas)   canvas.hidden   = false;
  if (fallback) fallback.hidden = true;

  const byHour = {};
  withHour.forEach(p => {
    const h = p.heure;
    if (!byHour[h]) byHour[h] = [];
    byHour[h].push(p.tauxEngagementHorsClics || 0);
  });

  const hours  = Object.keys(byHour).map(Number).sort((a, b) => a - b);
  const values = hours.map(h => avg(byHour[h], 0) || byHour[h].reduce((s, v) => s + v, 0) / byHour[h].length);
  const maxVal = Math.max(...values);

  const baseColor = DATA_COLORS()[0];
  const bgColors  = values.map(v => v === maxVal ? baseColor : hexToRgba(baseColor, 0.35));

  const labels = hours.map(h => `${String(h).padStart(2, '0')}h`);

  const ctx = canvas.getContext('2d');
  state.charts['chart-ts-hour'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Engagement hors clics',
        data: values,
        backgroundColor: bgColors,
        borderRadius: 4,
        borderSkipped: false,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => `${labels[items[0].dataIndex]} — ${byHour[hours[items[0].dataIndex]].length} post(s)`,
            label: (item)  => ` Engagement hors clics : ${fmtPct(item.parsed.y)}`,
          },
        },
      },
      scales: {
        x: scaleX(),
        y: scaleY({ ticks: { callback: (v) => `${fmtDec(v)} %` } }),
      },
    },
  });
}

/* ── Line : Évolution mensuelle ───────────────────────────── */
function renderTSTrendChart(posts) {
  destroyChart('chart-ts-trend');
  const canvas = $('chart-ts-trend');
  if (!canvas) return;

  const color = DATA_COLORS()[0];

  const byMonth = Array.from({ length: 12 }, (_, m) => {
    const rows = posts.filter(r => r.date && r.date.getMonth() === m);
    return rows.length > 0 ? avg(rows, 'tauxEngagementHorsClics') : null;
  });
  const monthCounts = Array.from({ length: 12 }, (_, m) => posts.filter(r => r.date && r.date.getMonth() === m).length);

  const ctx = canvas.getContext('2d');
  state.charts['chart-ts-trend'] = new Chart(ctx, {
    type: 'line',
    data: {
      labels: MONTH_LABELS,
      datasets: [{
        label: 'Engagement hors clics',
        data: byMonth,
        borderColor: color,
        backgroundColor: 'transparent',
        pointBackgroundColor: color,
        pointStyle: 'circle',
        pointRadius: lastPointRadius(),
        pointHoverRadius: 4,
        borderWidth: 2,
        tension: 0,
        spanGaps: true,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title:  (items) => MONTH_LABELS[items[0].dataIndex],
            label:  (item)  => item.parsed.y !== null
              ? ` Engagement : ${fmtPct(item.parsed.y)} (${postsLabel(monthCounts[item.dataIndex])})`
              : ' Aucun post ce mois',
          },
        },
      },
      scales: {
        x: scaleX(),
        y: scaleY({ ticks: { callback: (v) => `${fmtDec(v)} %` } }),
      },
    },
  });
}

/* ── Bar groupé : Performance par média ───────────────────── */
function renderTSMediaChart(posts) {
  destroyChart('chart-ts-media');
  const canvas   = $('chart-ts-media');
  const fallback = $('ts-media-fallback');

  const validPosts = posts.filter(p => p.media && p.media !== '—');
  const mediaTypes = [...new Set(validPosts.map(p => p.media))].sort();

  if (mediaTypes.length < 2) {
    if (canvas)   canvas.hidden   = true;
    if (fallback) fallback.hidden = false;
    return;
  }
  if (canvas)   canvas.hidden   = false;
  if (fallback) fallback.hidden = true;

  const colors = DATA_COLORS();
  const mediaCounts = mediaTypes.map(m => validPosts.filter(p => p.media === m).length);
  const typImps = mediaTypes.map(m => {
    const group = validPosts.filter(p => p.media === m);
    return median(group.map(p => p.impressions));
  });
  const avgEngs = mediaTypes.map(m => {
    const group = validPosts.filter(p => p.media === m);
    return avg(group, 'tauxEngagementHorsClics');
  });

  const ctx = canvas.getContext('2d');
  state.charts['chart-ts-media'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: mediaTypes.map((m, i) => [m, postsLabel(mediaCounts[i])]),
      datasets: [
        {
          label: 'Impressions (post typique)',
          data: typImps,
          backgroundColor: hexToRgba(colors[0], 0.85),
          borderRadius: 4,
          yAxisID: 'yImp',
        },
        {
          label: 'Engagement hors clics (%)',
          data: avgEngs,
          backgroundColor: hexToRgba(colors[1], 0.85),
          borderRadius: 4,
          yAxisID: 'yEng',
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: (items) => `${mediaTypes[items[0].dataIndex]} · ${postsLabel(mediaCounts[items[0].dataIndex])}`,
            label: (item) => item.datasetIndex === 0
              ? ` Impressions (post typique) : ${fmt(item.parsed.y)}`
              : ` Engagement : ${fmtPct(item.parsed.y)}`,
          },
        },
      },
      scales: {
        x: scaleX(),
        yImp: {
          ...scaleY({ ticks: { callback: (v) => fmtK(v) } }),
          position: 'left',
        },
        yEng: {
          ...scaleY({ ticks: { callback: (v) => `${fmtDec(v)} %` } }),
          position: 'right',
          grid: { display: false },
        },
      },
    },
  });
}

/* ── Leaderboard table for Theme Analysis ────────────────── */
const tsLeaderState = {
  searchQuery: '',
  sortCol: 'ratio',
  sortDir: 'desc',
  page: 1,
  pageSize: 20,
};

/* ─────────────────────────────────────────────────────────────
   Top 5 / Flop 5 — bloc générique partagé entre Thèmes et Liste
   ───────────────────────────────────────────────────────────── */

function fmtScoreRatio(r) {
  if (r === null || !isFinite(r)) return '—';
  return `${r.toFixed(2).replace('.', ',')}×`;
}

function scoreRatioPillClass(r) {
  if (r === null || !isFinite(r)) return 'engagement-pill--low';
  if (r >= 1.2) return 'engagement-pill--high';
  if (r >= 0.8) return 'engagement-pill--mid';
  return 'engagement-pill--low';
}

/**
 * @param {object} cfg
 * @param {string} cfg.containerId       - id of the .tops-flops grid wrapper
 * @param {Array}  cfg.posts             - posts à classer (déjà filtrés si besoin)
 * @param {Array}  cfg.allData           - dataset de référence pour les médianes par format
 * @param {string} cfg.mode              - 'normalized' | 'raw'
 * @param {string} cfg.toggleSelector    - sélecteur des boutons toggle
 * @param {Function} cfg.onModeChange    - callback(newMode) déclenché au clic toggle
 * @param {object} cfg.secondCol         - { key: 'theme'|'media', label: 'Thème'|'Média' }
 * @param {string} [cfg.emptyIcon]       - lucide icon pour l'empty state
 * @param {number} [cfg.count=5]         - nombre de posts de chaque côté
 */
function renderTopFlopBlock(cfg) {
  const container = $(cfg.containerId);
  if (!container) return;

  const MIN_IMPRESSIONS_ABS = 100;       // filet absolu
  const REACH_FLOOR_FACTOR  = 0.5;       // seuil relatif: 50 % de la médiane format
  const MIN_FORMAT_SAMPLES  = 5;         // taille mini d'un format pour normaliser
  const LOW_REACH_FACTOR    = 1.0;       // flag "audience restreinte" si < médiane format

  /* Peer group : tous les posts du dataset de référence avec ≥ 100 impressions.
     Sert de base à toutes les médianes (engagement ET impressions). */
  const allPeers = cfg.allData.filter(p => p.impressions >= MIN_IMPRESSIONS_ABS);
  const peersByMedia = groupBy(allPeers, 'media');

  /* Médiane d'impressions par format — base pour le seuil relatif et le flag. */
  const medianImpressionsByMedia = {};
  Object.keys(peersByMedia).forEach(m => {
    medianImpressionsByMedia[m] = median(peersByMedia[m].map(p => p.impressions));
  });

  /* Set scoré : posts avec ≥ max(100, 50 % médiane format). */
  const eligible = cfg.posts.filter(p => {
    if (p.impressions < MIN_IMPRESSIONS_ABS) return false;
    const fm = medianImpressionsByMedia[p.media];
    if (!fm) return true;
    return p.impressions >= Math.max(MIN_IMPRESSIONS_ABS, fm * REACH_FLOOR_FACTOR);
  });

  if (eligible.length < 2) {
    container.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1">
        <i data-lucide="${cfg.emptyIcon || 'bar-chart-2'}" aria-hidden="true"></i>
        <p class="empty-state__title">Données insuffisantes</p>
        <p class="empty-state__desc">Il faut au moins 2 posts assez vus pour établir un classement : au moins ${MIN_IMPRESSIONS_ABS} impressions, et au moins la moitié de celles d'un post typique du même format.</p>
      </div>`;
    if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': '2' } });
    syncTopFlopToggle(cfg);
    return;
  }

  const mode = cfg.mode;

  /* Médiane "leave-one-out" sur une clé donnée pour les pairs d'un format. */
  function looMedian(post, peers, key) {
    const looPeers = peers.filter(q => q !== post);
    if (looPeers.length === 0) return null;
    return median(looPeers.map(q => q[key]));
  }

  const scored = eligible.map(p => {
    const peers = peersByMedia[p.media] || [];
    let rateRatio  = null;
    let reachRatio = null;
    let composite  = null;

    if (peers.length >= MIN_FORMAT_SAMPLES) {
      const baseRate  = looMedian(p, peers, 'tauxEngagementHorsClics');
      /* Portée : score × de l'année plutôt qu'impressions brutes, pour ne pas
         désavantager les posts d'années où le compte était plus petit. */
      const baseReach = looMedian(p, peers, 'ratio');
      if (baseRate  && baseRate  > 0) rateRatio  = p.tauxEngagementHorsClics / baseRate;
      if (baseReach && baseReach > 0) reachRatio = (p.ratio || 0) / baseReach;
      if (rateRatio !== null && reachRatio !== null && rateRatio > 0 && reachRatio > 0) {
        composite = Math.sqrt(rateRatio * reachRatio);
      }
    }

    /* Flag "audience restreinte" : impressions sous la médiane du format. */
    const fm = medianImpressionsByMedia[p.media];
    const lowReach = !!(fm && p.impressions < fm * LOW_REACH_FACTOR);

    let _score;
    if (mode === 'global')          _score = composite !== null ? composite  : -Infinity;
    else if (mode === 'normalized') _score = rateRatio !== null ? rateRatio  : -Infinity;
    else                            _score = p.tauxEngagementHorsClics;

    return { ...p, _ratio: rateRatio, _reachRatio: reachRatio, _composite: composite, _lowReach: lowReach, _score };
  });

  const needsScore = (mode === 'global' || mode === 'normalized');
  const ranked = needsScore
    ? scored.filter(p => p._score !== -Infinity).sort((a, b) => b._score - a._score)
    : [...scored].sort((a, b) => b._score - a._score);

  /* Comparer à son format exige au moins 5 posts du même format dans la référence :
     sur une période courte, aucun post n'est classable dans ces modes. */
  if (ranked.length < 2) {
    container.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1">
        <i data-lucide="${cfg.emptyIcon || 'bar-chart-2'}" aria-hidden="true"></i>
        <p class="empty-state__title">Pas assez de posts par format</p>
        <p class="empty-state__desc">Pour comparer un post à son format, il faut au moins ${MIN_FORMAT_SAMPLES} posts du même format (image, vidéo…) sur la période. Choisis « Engagement seul » ou élargis la période.</p>
      </div>`;
    if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': '2' } });
    syncTopFlopToggle(cfg);
    return;
  }

  /* Avec peu de posts classés, les deux listes se partagent le classement
     (moitié haute / moitié basse) au lieu de montrer un même post des deux côtés. */
  const count = cfg.count || 5;
  const nTop  = Math.min(count, Math.ceil(ranked.length / 2));
  const nFlop = Math.min(count, ranked.length - nTop);
  const top5  = ranked.slice(0, nTop);
  const flop5 = ranked.slice(ranked.length - nFlop).reverse();

  const secondKey   = cfg.secondCol.key;
  const secondLabel = cfg.secondCol.label;

  function buildTable(items, cellClass, idxPrefix) {
    let scoreHeader, headerHelp;
    if (mode === 'global') {
      scoreHeader = 'Score global';
      headerHelp  = ' title="Combine l\'engagement et les impressions du post, comparés à ceux d\'un post typique du même format. 1,5× = 50 % au-dessus."';
    } else if (mode === 'normalized') {
      scoreHeader = 'Vs son format';
      headerHelp  = ' title="Taux d\'engagement du post comparé à celui d\'un post typique du même format. 1,5× = 50 % de mieux."';
    } else {
      scoreHeader = 'Engagement';
      headerHelp  = '';
    }

    return `<div class="table-wrapper"><table class="data-table">
      <thead><tr>
        <th>Publication</th>
        <th>${escHtml(secondLabel)}</th>
        <th class="text-right"${headerHelp}>${scoreHeader}</th>
        <th class="text-right">Impressions</th>
      </tr></thead>
      <tbody>${items.map((row, i) => {
        let scoreCell;
        if (mode === 'global') {
          scoreCell = `<span class="engagement-pill ${scoreRatioPillClass(row._composite)}">${fmtScoreRatio(row._composite)}</span>`;
        } else if (mode === 'normalized') {
          scoreCell = `<span class="engagement-pill ${scoreRatioPillClass(row._ratio)}">${fmtScoreRatio(row._ratio)}</span>`;
        } else {
          scoreCell = `<span class="engagement-pill ${engagementClass(row.tauxEngagementHorsClics)}">${fmtPct(row.tauxEngagementHorsClics)}</span>`;
        }
        const lowReachIcon = row._lowReach
          ? `<i data-lucide="eye-off" class="tf-low-reach-icon" aria-hidden="true" title="Moins vu que d'habitude — impressions sous celles d'un post typique du même format"></i>`
          : '';
        const secondVal = row[secondKey];
        return `
        <tr class="tf-row" data-tf-idx="${idxPrefix}-${i}">
          <td class="${cellClass}">
            <span class="pub-title">${escHtml(truncate(row.publication, 35))}</span>
            ${lowReachIcon}
          </td>
          <td class="${cellClass}">${secondVal !== '—' ? `<span class="badge badge--neutral">${escHtml(secondVal)}</span>` : '<span style="color:var(--color-text-subtle)">—</span>'}</td>
          <td class="text-right ${cellClass}">${scoreCell}</td>
          <td class="text-right ${cellClass}">${fmt(row.impressions)}</td>
        </tr>`;
      }).join('')}
      </tbody></table></div>`;
  }

  /* « Les 5 posts qui… », « Le post qui… » : le nombre affiché est le nombre réel */
  const posts = (n, plural, singular) => n > 1 ? `Les ${n} posts ${plural}` : `Le post ${singular}`;
  let topLabel, flopLabel;
  if (mode === 'global') {
    topLabel  = posts(top5.length,  'qui ont le mieux marché', 'qui a le mieux marché');
    flopLabel = posts(flop5.length, 'qui ont le moins bien marché', 'qui a le moins bien marché');
  } else if (mode === 'normalized') {
    topLabel  = posts(top5.length,  'les plus au-dessus de leur format', 'le plus au-dessus de son format');
    flopLabel = posts(flop5.length, 'les plus en dessous de leur format', 'le plus en dessous de son format');
  } else {
    topLabel  = posts(top5.length,  'les plus engageants', 'le plus engageant');
    flopLabel = posts(flop5.length, 'les moins engageants', 'le moins engageant');
  }

  container.innerHTML = `
    <div class="tops-flops__col">
      <h4 class="tops-flops__heading tops-flops__heading--top">
        <i data-lucide="arrow-up-circle" aria-hidden="true"></i>
        ${topLabel}
      </h4>
      ${buildTable(top5, 'cell--top', 'top')}
    </div>
    <div class="tops-flops__col">
      <h4 class="tops-flops__heading tops-flops__heading--flop">
        <i data-lucide="arrow-down-circle" aria-hidden="true"></i>
        ${flopLabel}
      </h4>
      ${buildTable(flop5, 'cell--bottom', 'flop')}
    </div>
  `;

  /* Lookup map for hover tooltip. */
  const rowsByIdx = {};
  top5.forEach((p, i)  => { rowsByIdx[`top-${i}`]  = p; });
  flop5.forEach((p, i) => { rowsByIdx[`flop-${i}`] = p; });

  container.querySelectorAll('tr.tf-row').forEach(tr => {
    const post = rowsByIdx[tr.dataset.tfIdx];
    if (!post) return;
    tr.addEventListener('mouseenter', () => showRowTooltip(tr, post, mode));
    tr.addEventListener('mouseleave', hideRowTooltip);
  });

  syncTopFlopToggle(cfg);

  if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': '2' } });
}

function syncTopFlopToggle(cfg) {
  document.querySelectorAll(cfg.toggleSelector).forEach(btn => {
    const isActive = btn.dataset.mode === cfg.mode;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    if (!btn.dataset.bound) {
      btn.dataset.bound = '1';
      btn.addEventListener('click', () => {
        cfg.onModeChange(btn.dataset.mode);
      });
    }
  });
}

function renderTSTopFlopBlock(posts, allData) {
  renderTopFlopBlock({
    containerId: 'ts-topflop-block',
    posts,
    allData,
    mode: state.tsTopFlopMode,
    toggleSelector: '.ts-tf-toggle',
    secondCol: { key: 'media', label: 'Média' },
    onModeChange: (newMode) => {
      if (state.tsTopFlopMode === newMode) return;
      state.tsTopFlopMode = newMode;
      const all = state.filteredData;
      const themePosts = all.filter(d => d.theme === state.themeStats);
      renderTSTopFlopBlock(themePosts, all);
    },
  });
}

/* ── Tooltip riche au survol des lignes Top/Flop ── */
function getRowTooltipEl() {
  let el = document.getElementById('tf-row-tooltip');
  if (!el) {
    el = document.createElement('div');
    el.id = 'tf-row-tooltip';
    el.className = 'tf-tooltip';
    el.setAttribute('role', 'tooltip');
    el.hidden = true;
    document.body.appendChild(el);
  }
  return el;
}

function showRowTooltip(rowEl, post, mode) {
  const tip = getRowTooltipEl();

  const dateStr = post.date
    ? post.date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })
    : '—';
  const heureStr = (post.heure !== null && post.heure !== undefined)
    ? ` · ${String(post.heure).padStart(2, '0')}h`
    : '';
  const fullTitle = post.publication && post.publication.trim() ? post.publication : '(sans titre)';

  let ratioBlock = '';
  if (mode === 'global' && post._composite !== null && isFinite(post._composite)) {
    const rateStr  = (post._ratio      !== null && isFinite(post._ratio))      ? `${post._ratio.toFixed(2).replace('.', ',')}×`      : '—';
    const reachStr = (post._reachRatio !== null && isFinite(post._reachRatio)) ? `${post._reachRatio.toFixed(2).replace('.', ',')}×` : '—';
    ratioBlock = `<div class="tf-tooltip__ratio">
      <span class="tf-tooltip__ratio-value">${post._composite.toFixed(2).replace('.', ',')}×</span>
      <span class="tf-tooltip__ratio-label">score global (engagement ${rateStr} · impressions ${reachStr}, vs posts du même format)</span>
    </div>`;
  } else if (mode === 'normalized' && post._ratio !== null && isFinite(post._ratio)) {
    ratioBlock = `<div class="tf-tooltip__ratio">
      <span class="tf-tooltip__ratio-value">${post._ratio.toFixed(2).replace('.', ',')}×</span>
      <span class="tf-tooltip__ratio-label">vs un post ${escHtml(post.media)} typique</span>
    </div>`;
  }

  const lowReachBanner = post._lowReach
    ? `<div class="tf-tooltip__warn">
         <i data-lucide="eye-off" aria-hidden="true"></i>
         <span>Moins vu que d'habitude — impressions sous celles d'un post typique du même format</span>
       </div>`
    : '';

  tip.innerHTML = `
    <div class="tf-tooltip__head">
      <p class="tf-tooltip__date">${escHtml(dateStr)}${escHtml(heureStr)}</p>
      <p class="tf-tooltip__title">${escHtml(fullTitle)}</p>
      <div class="tf-tooltip__meta">
        ${post.media !== '—' ? `<span class="badge badge--neutral">${escHtml(post.media)}</span>` : ''}
        ${post.type && post.type !== '—' ? `<span class="tf-tooltip__type">${escHtml(post.type)}</span>` : ''}
      </div>
    </div>
    ${ratioBlock}
    ${lowReachBanner}
    <div class="tf-tooltip__stats">
      <div class="tf-tooltip__stat">
        <span class="tf-tooltip__stat-label">Impressions</span>
        <span class="tf-tooltip__stat-value">${fmt(post.impressions)}</span>
      </div>
      <div class="tf-tooltip__stat">
        <span class="tf-tooltip__stat-label">Hors clics</span>
        <span class="tf-tooltip__stat-value">${fmtPct(post.tauxEngagementHorsClics)}</span>
      </div>
      <div class="tf-tooltip__stat">
        <span class="tf-tooltip__stat-label">Réactions</span>
        <span class="tf-tooltip__stat-value">${fmt(post.reactions)}</span>
      </div>
      <div class="tf-tooltip__stat">
        <span class="tf-tooltip__stat-label">Commentaires</span>
        <span class="tf-tooltip__stat-value">${fmt(post.commentaires)}</span>
      </div>
      <div class="tf-tooltip__stat">
        <span class="tf-tooltip__stat-label">Republications</span>
        <span class="tf-tooltip__stat-value">${fmt(post.republis)}</span>
      </div>
      <div class="tf-tooltip__stat">
        <span class="tf-tooltip__stat-label">Clics</span>
        <span class="tf-tooltip__stat-value">${fmt(post.clics)}</span>
      </div>
    </div>
  `;

  if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': '2' } });

  /* Reveal hors-écran avant la mesure pour obtenir des dimensions valides. */
  tip.style.left = '-9999px';
  tip.style.top  = '-9999px';
  tip.hidden = false;

  /* Position : à droite de la ligne par défaut, sinon à gauche, sinon dessus. */
  const rect = rowEl.getBoundingClientRect();
  const tipRect = tip.getBoundingClientRect();
  const margin  = 12;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left = rect.right + margin;
  let top  = rect.top + rect.height / 2 - tipRect.height / 2;

  if (left + tipRect.width > vw - margin) {
    left = rect.left - tipRect.width - margin;
  }
  if (left < margin) {
    left = Math.max(margin, Math.min(vw - tipRect.width - margin, rect.left));
    top  = rect.top - tipRect.height - margin;
    if (top < margin) top = rect.bottom + margin;
  }
  top = Math.max(margin, Math.min(vh - tipRect.height - margin, top));

  tip.style.left = `${left}px`;
  tip.style.top  = `${top}px`;
}

function hideRowTooltip() {
  const tip = document.getElementById('tf-row-tooltip');
  if (tip) tip.hidden = true;
}

function renderTSTopFlop(posts) {
  const container = $('ts-topflop');
  if (!container) return;

  tsLeaderState.searchQuery = '';
  tsLeaderState.page = 1;

  container.innerHTML = `
    <section class="table-section" aria-label="Classement des publications du thème">
      <div class="table-section__header">
        <div class="table-section__title-group">
          <p class="section-label">Détail du thème</p>
          <h2 class="section-title">Toutes les publications du thème</h2>
          <p class="section-desc">Clique sur un en-tête de colonne pour trier.</p>
        </div>
        <div class="table-section__controls">
          <div class="search-field">
            <i data-lucide="search" aria-hidden="true"></i>
            <input
              type="search"
              id="ts-table-search"
              class="search-field__input"
              placeholder="Rechercher une publication…"
              aria-label="Rechercher dans les publications"
            />
          </div>
          <span class="table-count" id="ts-table-count"></span>
          <div class="chart-info-wrapper">
            <button class="chart-info-btn" type="button" aria-label="Comment lire : Toutes les publications du thème">
              <i data-lucide="info" aria-hidden="true"></i>
            </button>
            <div class="chart-info-popover" role="tooltip">
              <p class="chart-info-popover__title">Comment lire ce tableau</p>
              <div class="chart-info-popover__section">
                <p class="chart-info-popover__section-label">Ce que ça montre</p>
                <p class="chart-info-popover__text">Chaque post de la période avec tous ses chiffres : impressions, réactions, commentaires, republications, clics, taux de clics et engagement hors clics.</p>
              </div>
              <div class="chart-info-popover__section">
                <p class="chart-info-popover__section-label">Comment le lire</p>
                <p class="chart-info-popover__text">Pastille d'engagement <strong>verte</strong> : parmi le quart de tes posts les plus engageants de tout ton historique. <strong>Orange</strong> : dans ta normale. <strong>Grise</strong> : parmi le quart le moins engageant.</p>
                <p class="chart-info-popover__text">Colonne « Hors clics » : l'engagement sans compter les clics, pour isoler les réactions, commentaires et republications.</p>
              </div>
              <div class="chart-info-popover__section">
                <p class="chart-info-popover__section-label">Attention à</p>
                <p class="chart-info-popover__text">À partir de 10 posts, les cases colorées signalent les 10 % meilleurs et les 10 % plus faibles de chaque colonne, parmi les posts affichés : elles changent quand tu filtres ou que tu recherches.</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="table-wrapper" role="region" aria-label="Tableau scrollable">
        <table class="data-table" id="ts-posts-table" aria-label="Publications du thème">
          <thead>
            <tr>
              <th class="sortable" data-col="date" tabindex="0" aria-sort="none">
                Date <span class="sort-icon" aria-hidden="true">↕</span>
              </th>
              <th class="sortable col-pub" data-col="publication" tabindex="0" aria-sort="none">
                Publication <span class="sort-icon" aria-hidden="true">↕</span>
              </th>
              <th class="sortable text-right" data-col="impressions" tabindex="0" aria-sort="none">
                Impressions <span class="sort-icon" aria-hidden="true">↕</span>
              </th>
              <th class="sortable text-right" data-col="ratio" tabindex="0" aria-sort="none"
                  title="Impressions du post ÷ impressions d'un post typique de son année. ×2 = vu deux fois plus qu'un post ordinaire de la même année.">
                Vs typique <span class="sort-icon" aria-hidden="true">↕</span>
              </th>
              <th class="sortable text-right" data-col="reactions" tabindex="0" aria-sort="none">
                Réactions <span class="sort-icon" aria-hidden="true">↕</span>
              </th>
              <th class="sortable text-right" data-col="commentaires" tabindex="0" aria-sort="none">
                Commentaires <span class="sort-icon" aria-hidden="true">↕</span>
              </th>
              <th class="sortable text-right" data-col="republis" tabindex="0" aria-sort="none">
                Republications <span class="sort-icon" aria-hidden="true">↕</span>
              </th>
              <th class="sortable text-right" data-col="clics" tabindex="0" aria-sort="none">
                Clics <span class="sort-icon" aria-hidden="true">↕</span>
              </th>
              <th class="sortable text-right" data-col="tauxClics" tabindex="0" aria-sort="none">
                Taux de clics <span class="sort-icon" aria-hidden="true">↕</span>
              </th>
              <th class="sortable text-right" data-col="engagement" tabindex="0" aria-sort="none"
                  title="Engagement hors clics : réactions, commentaires et republications ÷ impressions">
                Engagement <span class="sort-icon" aria-hidden="true">↕</span>
              </th>
              <th>Média</th>
            </tr>
          </thead>
          <tbody id="ts-table-body"></tbody>
        </table>
      </div>

      <div class="empty-state" id="ts-table-empty" hidden>
        <i data-lucide="search-x" aria-hidden="true"></i>
        <p class="empty-state__title">Aucun résultat</p>
        <p class="empty-state__desc">Aucune publication ne correspond à votre recherche.</p>
        <button type="button" class="btn btn--secondary btn--sm" id="ts-clear-search-btn">
          Réinitialiser la recherche
        </button>
      </div>

      <div class="pagination" id="ts-pagination">
        <span class="pagination__info" id="ts-pagination-info"></span>
        <div class="pagination__controls">
          <button type="button" class="btn btn--ghost btn--sm" id="ts-page-prev" disabled aria-label="Page précédente">
            <i data-lucide="chevron-left" aria-hidden="true"></i>
          </button>
          <span class="pagination__current" id="ts-pagination-current"></span>
          <button type="button" class="btn btn--ghost btn--sm" id="ts-page-next" aria-label="Page suivante">
            <i data-lucide="chevron-right" aria-hidden="true"></i>
          </button>
        </div>
      </div>
    </section>`;

  const searchInput = document.getElementById('ts-table-search');
  const clearBtn    = document.getElementById('ts-clear-search-btn');
  const prevBtn     = document.getElementById('ts-page-prev');
  const nextBtn     = document.getElementById('ts-page-next');

  searchInput.addEventListener('input', () => {
    tsLeaderState.searchQuery = searchInput.value;
    tsLeaderState.page = 1;
    renderTSTable(posts);
  });

  clearBtn.addEventListener('click', () => {
    tsLeaderState.searchQuery = '';
    searchInput.value = '';
    tsLeaderState.page = 1;
    renderTSTable(posts);
  });

  prevBtn.addEventListener('click', () => { tsLeaderState.page--; renderTSTable(posts); });
  nextBtn.addEventListener('click', () => { tsLeaderState.page++; renderTSTable(posts); });

  document.querySelectorAll('#ts-posts-table th.sortable').forEach(th => {
    th.addEventListener('click', () => {
      const col = th.dataset.col;
      if (tsLeaderState.sortCol === col) {
        tsLeaderState.sortDir = tsLeaderState.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        tsLeaderState.sortCol = col;
        tsLeaderState.sortDir = 'desc';
      }
      tsLeaderState.page = 1;
      renderTSTable(posts);
    });
    th.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); th.click(); }
    });
  });

  renderTSTable(posts);
}

function renderTSTable(posts) {
  const q = tsLeaderState.searchQuery.toLowerCase().trim();

  let data = posts.filter(row => {
    if (!q) return true;
    return (
      (row.publication || '').toLowerCase().includes(q) ||
      (row.media || '').toLowerCase().includes(q)
    );
  });

  data = sortData(data, tsLeaderState.sortCol, tsLeaderState.sortDir);

  const engValues      = data.map(d => d.tauxEngagementHorsClics).sort((a, b) => a - b);
  const ratioValues    = data.map(d => d.ratio || 0).sort((a, b) => a - b);
  const imprValues     = data.map(d => d.impressions).sort((a, b) => a - b);
  const reactValues    = data.map(d => d.reactions).sort((a, b) => a - b);
  const commValues     = data.map(d => d.commentaires).sort((a, b) => a - b);
  const repValues      = data.map(d => d.republis).sort((a, b) => a - b);
  const clicsRawValues = data.map(d => d.clics).sort((a, b) => a - b);
  const clicsValues    = data.map(d => d.tauxClics).sort((a, b) => a - b);

  const p10 = (arr) => arr.length >= 10 ? arr[Math.floor(arr.length * 0.1)] : -Infinity;
  const p90 = (arr) => arr.length >= 10 ? arr[Math.floor(arr.length * 0.9)] : Infinity;

  const engP10      = p10(engValues),      engP90      = p90(engValues);
  const ratioP10    = p10(ratioValues),    ratioP90    = p90(ratioValues);
  const imprP10     = p10(imprValues),     imprP90     = p90(imprValues);
  const reactP10    = p10(reactValues),    reactP90    = p90(reactValues);
  const commP10     = p10(commValues),     commP90     = p90(commValues);
  const repP10      = p10(repValues),      repP90      = p90(repValues);
  const clicsRawP10 = p10(clicsRawValues), clicsRawP90 = p90(clicsRawValues);
  const clicsP10    = p10(clicsValues),    clicsP90    = p90(clicsValues);

  function cellClass(val, low, high) {
    if (val >= high) return 'cell--top';
    if (val <= low)  return 'cell--bottom';
    return '';
  }

  document.querySelectorAll('#ts-posts-table th.sortable').forEach(th => {
    th.classList.toggle('is-sorted', th.dataset.col === tsLeaderState.sortCol);
    th.setAttribute('aria-sort', th.dataset.col === tsLeaderState.sortCol
      ? (tsLeaderState.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
    const icon = th.querySelector('.sort-icon');
    if (icon) icon.textContent = th.dataset.col === tsLeaderState.sortCol
      ? (tsLeaderState.sortDir === 'asc' ? '↑' : '↓') : '↕';
  });

  const total = posts.length;
  document.getElementById('ts-table-count').textContent = q
    ? `${data.length} / ${total} résultat${data.length !== 1 ? 's' : ''}`
    : `${total} publication${total !== 1 ? 's' : ''}`;

  const tableEmpty   = document.getElementById('ts-table-empty');
  const tableWrapper = document.getElementById('ts-table-body').closest('.table-wrapper');
  tableEmpty.hidden = data.length > 0;
  if (tableWrapper) tableWrapper.style.display = data.length === 0 ? 'none' : '';

  const totalPages = Math.max(1, Math.ceil(data.length / tsLeaderState.pageSize));
  if (tsLeaderState.page > totalPages) tsLeaderState.page = totalPages;
  const start    = (tsLeaderState.page - 1) * tsLeaderState.pageSize;
  const end      = Math.min(start + tsLeaderState.pageSize, data.length);
  const pageData = data.slice(start, end);

  document.getElementById('ts-pagination-info').textContent    = data.length > 0 ? `${start + 1}–${end} sur ${data.length}` : '';
  document.getElementById('ts-pagination-current').textContent = data.length > 0 ? `Page ${tsLeaderState.page} / ${totalPages}` : '';
  document.getElementById('ts-page-prev').disabled = tsLeaderState.page <= 1;
  document.getElementById('ts-page-next').disabled = tsLeaderState.page >= totalPages;
  document.getElementById('ts-pagination').style.display = data.length > tsLeaderState.pageSize ? '' : 'none';

  document.getElementById('ts-table-body').innerHTML = pageData.map(row => `
    <tr>
      <td style="white-space:nowrap;font-variant-numeric:tabular-nums;font-family:var(--font-mono);font-size:13px;">
        ${formatDisplayDate(row.date)}
      </td>
      <td class="col-pub">
        <span class="pub-title" title="${escHtml(row.publication)}">
          ${escHtml(row.publication) || '<em style="color:var(--color-text-subtle)">Sans titre</em>'}
        </span>
      </td>
      <td class="text-right ${cellClass(row.impressions, imprP10, imprP90)}">${fmt(row.impressions)}</td>
      <td class="text-right ${cellClass(row.ratio || 0, ratioP10, ratioP90)}"><strong>${fmtX(row.ratio || 0)}</strong></td>
      <td class="text-right ${cellClass(row.reactions, reactP10, reactP90)}">${fmt(row.reactions)}</td>
      <td class="text-right ${cellClass(row.commentaires, commP10, commP90)}">${fmt(row.commentaires)}</td>
      <td class="text-right ${cellClass(row.republis, repP10, repP90)}">${fmt(row.republis)}</td>
      <td class="text-right ${cellClass(row.clics, clicsRawP10, clicsRawP90)}">${fmt(row.clics)}</td>
      <td class="text-right ${cellClass(row.tauxClics, clicsP10, clicsP90)}">${fmtPct(row.tauxClics)}</td>
      <td class="text-right ${cellClass(row.tauxEngagementHorsClics, engP10, engP90)}">
        <span class="engagement-pill ${engagementClass(row.tauxEngagementHorsClics)}">
          ${fmtPct(row.tauxEngagementHorsClics)}
        </span>
      </td>
      <td>${row.media !== '—' ? `<span class="badge badge--neutral">${escHtml(row.media)}</span>` : '<span style="color:var(--color-text-subtle)">—</span>'}</td>
    </tr>
  `).join('');
}


/* ═══════════════════════════════════════════════════════════════
   UTILITY FUNCTIONS
   ═══════════════════════════════════════════════════════════════ */

function sum(arr, key)  { return arr.reduce((acc, d) => acc + (d[key] || 0), 0); }
function avg(arr, key)  { return arr.length === 0 ? 0 : sum(arr, key) / arr.length; }

function median(arr) {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function groupBy(arr, key) {
  const map = {};
  arr.forEach(d => {
    const k = d[key];
    if (!map[k]) map[k] = [];
    map[k].push(d);
  });
  return map;
}

/* ═══════════════════════════════════════════════════════════════
   HISTORIQUE — BILAN DE L'ANNÉE : que retenir de l'année ?
   Suit le plan d'un bilan pour la direction : chiffres clés, long terme,
   temps forts, ce qui marche durablement, engagement, objectifs.
   Compare des années entières (ou les mêmes mois quand l'année est en
   cours) : les filtres de la barre latérale ne s'appliquent pas ici.
   ═══════════════════════════════════════════════════════════════ */

/* Nombre d'années montrées dans le tableau « Qu'est-ce qui marche durablement ? » */
const ANNUAL_MATRIX_YEARS = 4;
/* Sous ce nombre de posts sur toute la fenêtre, un groupe ne permet pas de conclure */
const ANNUAL_MIN_GROUP_POSTS = 6;
const GOALS_KEY = 'linkedin-analytics-goals';

/* Objectifs proposés dans le bilan 2026, préremplis tant que rien n'est saisi */
const SUGGESTED_GOALS = {
  2027: { posts: 75, impressions: 120000, typique: 1400, horsClics: 3.4, commentaires: 120, abonnes: 400 },
};

const MONTHS_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const yearOf = d => d.date.getFullYear();
const quoted = txt => `« ${escHtml(txt)} »`;
const postsOfYear = y => state.rawData.filter(d => yearOf(d) === y);

/* Période comparée : l'année entière si elle est finie, sinon de janvier au
   dernier mois publié, appliqué aussi à l'année précédente. */
function annualPeriod(year) {
  const inYear = postsOfYear(year);
  const complete = year < new Date().getFullYear() || inYear.length === 0;
  const lastMonth = complete ? 11 : Math.max(...inYear.map(d => d.date.getMonth()));
  return { year, prev: year - 1, lastMonth, complete };
}

const inAnnualPeriod = (d, year, lastMonth) => yearOf(d) === year && d.date.getMonth() <= lastMonth;

function periodLabel(p) {
  if (p.complete) return 'année complète';
  return p.lastMonth === 0 ? 'janvier' : `janvier à ${MONTHS_LONG[p.lastMonth]}`;
}

/* Dernier relevé d'abonnés de l'année jusqu'à lastMonth (inclus) */
function lastSubscriberReading(year, lastMonth = 11) {
  return state.subscriberData
    .filter(s => s.date.getFullYear() === year && s.date.getMonth() <= lastMonth)
    .sort((a, b) => a.date - b.date).pop() || null;
}

/* Abonnés gagnés de janvier à lastMonth : dernier relevé de la période moins
   le dernier relevé de l'année précédente. null si les relevés manquent. */
function annualSubscriberGain(year, lastMonth) {
  const end = lastSubscriberReading(year, lastMonth);
  const start = lastSubscriberReading(year - 1);
  return end && start ? end.abonnes - start.abonnes : null;
}

function annualMetrics(posts, year, lastMonth) {
  const imps = posts.map(p => p.impressions).sort((a, b) => b - a);
  const total = imps.reduce((a, b) => a + b, 0);
  const end = lastSubscriberReading(year, lastMonth);
  return {
    posts:        posts.length,
    impressions:  total,
    typique:      median(imps),
    horsClics:    median(posts.map(p => p.tauxEngagementHorsClics)),
    reactions:    sum(posts, 'reactions'),
    commentaires: sum(posts, 'commentaires'),
    sansCom:      posts.length ? posts.filter(p => p.commentaires === 0).length / posts.length * 100 : null,
    republis:     sum(posts, 'republis'),
    clics:        sum(posts, 'clics'),
    abonnes:      annualSubscriberGain(year, lastMonth),
    abonnesFin:   end ? end.abonnes : null,
    top5:         total ? imps.slice(0, 5).reduce((a, b) => a + b, 0) / total * 100 : 0,
  };
}

/* share : une part en %, comparée en points. lowerBetter : une baisse est bonne.
   neutral : pas de jugement bon / mauvais. */
const ANNUAL_ROWS = [
  { key: 'posts',        label: 'Posts publiés',                        fmt: v => fmt(v) },
  { key: 'impressions',  label: 'Impressions',                          fmt: v => fmt(v) },
  { key: 'typique',      label: "Impressions d'un post typique",        fmt: v => fmt(v) },
  { key: 'horsClics',    label: 'Engagement hors clics (post typique)', fmt: v => fmtPct(v) },
  { key: 'reactions',    label: 'Réactions',                            fmt: v => fmt(v) },
  { key: 'commentaires', label: 'Commentaires',                         fmt: v => fmt(v) },
  { key: 'sansCom',      label: 'Posts sans aucun commentaire',         fmt: v => fmtDec(v, 0) + ' %', share: true, lowerBetter: true },
  { key: 'republis',     label: 'Republications',                       fmt: v => fmt(v) },
  { key: 'clics',        label: 'Clics',                                fmt: v => fmt(v) },
  { key: 'abonnes',      label: 'Abonnés gagnés',                       fmt: v => fmt(v) },
  { key: 'abonnesFin',   label: 'Abonnés en fin de période',            fmt: v => fmt(v) },
  { key: 'top5',         label: 'Part des 5 posts les plus vus',        fmt: v => fmtDec(v, 0) + ' %', share: true, neutral: true },
];

function deltaBadge(cur, prev, row) {
  const none = '<span class="heatmap-cell--empty">—</span>';
  if (cur === null || prev === null || cur === undefined || prev === undefined) return none;
  const judge = up => row.neutral ? 'neutral' : (up !== !!row.lowerBetter ? 'up' : 'down');
  if (row.share) {
    const pts = cur - prev;
    if (Math.abs(pts) < 1) return '<span class="ts-kpi-delta ts-kpi-delta--neutral">stable</span>';
    const n = fmtDec(Math.abs(pts), 0);
    return `<span class="ts-kpi-delta ts-kpi-delta--${judge(pts > 0)}">${pts > 0 ? '+' : '−'}${n} pt${Math.abs(pts) >= 2 ? 's' : ''}</span>`;
  }
  if (!prev) return none;
  const diff = (cur - prev) / Math.abs(prev) * 100;
  if (Math.abs(diff) <= 5) return '<span class="ts-kpi-delta ts-kpi-delta--neutral">stable</span>';
  return `<span class="ts-kpi-delta ts-kpi-delta--${judge(diff > 0)}">${diff > 0 ? '▲ +' : '▼ −'}${fmtDec(Math.abs(diff), 0)} %</span>`;
}

function renderAnnuel() {
  const years = [...new Set(state.rawData.map(yearOf))].sort((a, b) => b - a);
  if (!years.length) return;
  if (!years.includes(state.annualYear)) state.annualYear = years[0];
  $('annual-year').innerHTML = years.map(y => `<option value="${y}"${y === state.annualYear ? ' selected' : ''}>${y}</option>`).join('');

  const p = annualPeriod(state.annualYear);
  $('annual-period').textContent = p.complete
    ? `Comparée à ${p.prev}, année complète.`
    : `Année en cours : comparée à ${p.prev} sur les mêmes mois (${periodLabel(p)}).`;
  $('annual-filter-note').hidden = !hasActiveFilter();

  const cur  = state.rawData.filter(d => inAnnualPeriod(d, p.year, p.lastMonth));
  const prev = state.rawData.filter(d => inAnnualPeriod(d, p.prev, p.lastMonth));
  const mCur  = annualMetrics(cur, p.year, p.lastMonth);
  const mPrev = prev.length ? annualMetrics(prev, p.prev, p.lastMonth) : null;

  renderAnnualSummary(p, mCur, mPrev);
  renderAnnualYears(p);
  renderAnnualTopFlop(cur);
  renderAnnualMonthsChart(p);
  renderAnnualFollowersChart(p);
  renderAnnualMatrix(p.year);
  renderAnnualEngagement(p.year);
  renderAnnualGoals(p, mCur);
  renderTakeaways('annuel', takeawaysAnnuel(p, cur, mCur, mPrev));
}

/* ── 1 · L'année en chiffres ── */
function renderAnnualSummary(p, mCur, mPrev) {
  $('annual-summary-desc').textContent = mPrev
    ? `${p.year} comparé à ${p.prev}, ${periodLabel(p)}.`
    : `Pas de données pour ${p.prev} : rien à comparer.`;
  const head = `<thead><tr><th scope="col">Indicateur</th><th scope="col">${p.prev}</th><th scope="col">${p.year}</th><th scope="col">Écart</th></tr></thead>`;
  const body = ANNUAL_ROWS.map(r => {
    const c = mCur[r.key], pv = mPrev ? mPrev[r.key] : null;
    const show = v => (v === null || v === undefined) ? '—' : r.fmt(v);
    return `<tr><td scope="row">${r.label}</td><td>${show(pv)}</td><td><strong>${show(c)}</strong></td><td>${deltaBadge(c, pv, r)}</td></tr>`;
  }).join('');
  $('annual-summary').innerHTML = `<table class="heatmap-table annual-table" aria-label="Chiffres clés de l'année">${head}<tbody>${body}</tbody></table>`;
}

/* ── 2 · Sur le long terme : une ligne par année ── */
function renderAnnualYears(p) {
  const years = [...new Set(state.rawData.map(yearOf))].sort((a, b) => a - b);
  const thisYear = new Date().getFullYear();
  const rows = years.map(y => {
    const posts = postsOfYear(y);
    const m = annualMetrics(posts, y, 11);
    const byMonth = Array(12).fill(0);
    posts.forEach(d => { byMonth[d.date.getMonth()] += d.impressions; });
    const best = byMonth.indexOf(Math.max(...byMonth));
    const share = m.impressions ? byMonth[best] / m.impressions * 100 : 0;
    const top = posts.filter(d => d.date.getMonth() === best).sort((a, b) => b.impressions - a.impressions)[0];
    const label = y === thisYear ? `${y}<span class="annual-sub">en cours</span>` : String(y);
    const isSel = y === p.year;
    return `<tr${isSel ? ' class="annual-row--selected"' : ''}><td scope="row">${label}</td>` +
      `<td>${fmt(m.posts)}</td><td>${fmt(m.impressions)}</td>` +
      `<td class="annual-cell--text">${MONTHS_LONG[best]} (${fmtDec(share, 0)}\u202f%)` +
      `${top ? `<span class="annual-sub">${escHtml(truncate(top.publication || 'Sans titre', 32))}</span>` : ''}</td>` +
      `<td>${fmt(m.typique)}</td><td>${fmtPct(m.horsClics)}</td>` +
      `<td>${m.abonnes === null ? '—' : fmt(m.abonnes)}</td><td>${m.abonnesFin === null ? '—' : fmt(m.abonnesFin)}</td></tr>`;
  }).join('');
  $('annual-years').innerHTML = `<table class="heatmap-table annual-table annual-years" aria-label="Chiffres par année">` +
    `<thead><tr><th scope="col">Année</th><th scope="col">Posts</th><th scope="col">Impressions</th><th scope="col">Mois le plus fort</th>` +
    `<th scope="col">Post typique</th><th scope="col">Hors clics</th><th scope="col">Abonnés gagnés</th>` +
    `<th scope="col">Abonnés fin d'année</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/* ── 3 · Temps forts : top 5 et flop 5 de la période ── */
function renderAnnualTopFlop(cur) {
  const box = $('annual-topflop');
  if (cur.length < 2) { box.innerHTML = '<p class="annual-muted">Pas assez de posts sur la période.</p>'; return; }
  const typ = median(cur.map(d => d.impressions));
  const sorted = [...cur].sort((a, b) => b.impressions - a.impressions);
  const n = Math.min(5, Math.floor(sorted.length / 2));
  const line = d => `<tr><td scope="row">${escHtml(truncate(d.publication || 'Sans titre', 45))}` +
    `<span class="annual-sub">${[formatDisplayDate(d.date), d.theme, d.media, d.humain, placeLabel(d)].filter(Boolean).map(escHtml).join(' · ')}</span></td>` +
    `<td>${fmt(d.impressions)}</td><td><strong>×${fmtDec(typ ? d.impressions / typ : 0)}</strong></td></tr>`;
  const table = (title, list) => `<div><p class="annual-list-title">${title}</p>` +
    `<table class="heatmap-table annual-table annual-topflop"><thead><tr><th scope="col">Post</th><th scope="col">Impressions</th><th scope="col">Vs post typique</th></tr></thead>` +
    `<tbody>${list.map(line).join('')}</tbody></table></div>`;
  box.innerHTML = `<div class="annual-topflop-grid">${table(`Les ${n} plus vus`, sorted.slice(0, n))}` +
    `${table(`Les ${n} moins vus`, sorted.slice(-n).reverse())}</div>`;
}

/* Barres mois par mois : année choisie (couleur pleine) et précédente (atténuée) */
function annualMonthlyBars(id, p, series, unitLabel) {
  destroyChart(id);
  const canvas = $(id);
  if (!canvas) return;
  const colors = DATA_COLORS();
  const months = p.complete ? 12 : p.lastMonth + 1;
  const datasets = [];
  if (series.prev.some(v => v !== null)) {
    datasets.push({ label: String(p.prev), data: series.prev, backgroundColor: hexToRgba(colors[1], 0.55), borderRadius: 4 });
  }
  datasets.push({ label: String(p.year), data: series.cur.slice(0, months), backgroundColor: colors[0], borderRadius: 4 });
  const totalCur = series.cur.reduce((a, b) => a + (b || 0), 0);

  state.charts[id] = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: { labels: MONTH_LABELS, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: legendSpec(),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: items => MONTHS_LONG[items[0].dataIndex],
            label: item => {
              const base = ` ${item.dataset.label} : ${fmt(item.parsed.y)} ${unitLabel}`;
              return item.dataset.label === String(p.year) && totalCur > 0
                ? `${base} (${fmtDec(item.parsed.y / totalCur * 100, 0)} % de la période)` : base;
            },
          },
        },
      },
      scales: {
        x: scaleX({ ticks: { color: C.muted() } }),
        y: scaleY({ beginAtZero: true, ticks: { color: C.muted(), callback: v => fmtK(v) } }),
      },
    },
  });
}

function renderAnnualMonthsChart(p) {
  const byMonth = year => {
    const imp = Array(12).fill(0);
    postsOfYear(year).forEach(d => { imp[d.date.getMonth()] += d.impressions; });
    return imp;
  };
  annualMonthlyBars('chart-annual-months', p, { cur: byMonth(p.year), prev: byMonth(p.prev) }, 'impressions');
}

/* Abonnés gagnés dans le mois : relevé du mois moins relevé du mois précédent */
function monthlyFollowerGains(year) {
  const byKey = {};
  state.subscriberData.forEach(s => { byKey[`${s.date.getFullYear()}-${s.date.getMonth()}`] = s.abonnes; });
  return Array.from({ length: 12 }, (_, m) => {
    const cur = byKey[`${year}-${m}`];
    const prev = m === 0 ? byKey[`${year - 1}-11`] : byKey[`${year}-${m - 1}`];
    return cur !== undefined && prev !== undefined ? cur - prev : null;
  });
}

function renderAnnualFollowersChart(p) {
  annualMonthlyBars('chart-annual-followers', p,
    { cur: monthlyFollowerGains(p.year), prev: monthlyFollowerGains(p.prev) }, 'abonnés gagnés');
}

/* ── 4 · Ce qui marche durablement ── */
function annualDimKey(dim) {
  switch (dim) {
    case 'media':   return d => d.media;
    case 'humain':  return d => d.humain;
    case 'zone':    return d => d.zone;
    case 'jour':    return d => d.date.getDay();
    case 'creneau': return d => {
      if (!hasHour(d)) return null;
      const sl = TIME_SLOTS.find(s => s.test(d.heure));
      return sl ? sl.name : null;
    };
    default:        return d => d.theme;
  }
}
const annualDimLabel = { theme: 'Thème', media: 'Format', jour: 'Jour', creneau: 'Moment', humain: 'Personnes visibles', zone: 'Zone ciblée' };
function annualKeyLabel(dim, k) {
  if (dim === 'jour') return JOURS_LONGS[k].replace(/^./, c => c.toUpperCase());
  if (dim === 'creneau') {
    const sl = TIME_SLOTS.find(s => s.name === k);
    return sl ? `${sl.name} (${sl.range})` : k;
  }
  return k;
}

/* Performance de chaque groupe, année par année, rapportée au post typique de l'année */
function annualGroupStats(endYear, dim) {
  const years = [];
  for (let y = endYear - ANNUAL_MATRIX_YEARS + 1; y <= endYear; y++) years.push(y);
  const keyFn = annualDimKey(dim);
  const yearMedian = {};
  years.forEach(y => { yearMedian[y] = median(postsOfYear(y).map(d => d.impressions)); });

  const groups = {};
  state.rawData.forEach(d => {
    const y = yearOf(d);
    if (!years.includes(y) || !yearMedian[y]) return;
    const k = keyFn(d);
    if (k === null || k === undefined || k === '—') return;
    const g = groups[k] = groups[k] || { key: k, byYear: {}, rel: [] };
    (g.byYear[y] = g.byYear[y] || []).push(d.impressions);
    g.rel.push(d.impressions / yearMedian[y]);
  });

  const rows = Object.values(groups).map(g => {
    const cells = {};
    years.forEach(y => {
      const imps = g.byYear[y];
      cells[y] = imps ? { ratio: median(imps) / yearMedian[y], count: imps.length } : null;
    });
    const total = g.rel.length;
    const global = median(g.rel);
    const judged = years.map(y => cells[y]).filter(c => c && c.count >= 2);
    const above = judged.filter(c => c.ratio > 1).length;
    let verdict, advice;
    if (total < ANNUAL_MIN_GROUP_POSTS || judged.length < 2) {
      verdict = { text: 'Peu de posts', cls: 'neutral' };
      advice = global >= 1.2 ? 'À tester davantage' : '—';
    } else if (global >= 1.1 && above / judged.length >= 2 / 3) {
      verdict = { text: 'Fort et régulier', cls: 'success' }; advice = 'Publier plus';
    } else if (global <= 0.9 && above / judged.length <= 1 / 3) {
      verdict = { text: 'Faible et régulier', cls: 'error' }; advice = 'Revoir ou réduire';
    } else {
      verdict = { text: 'Variable', cls: 'neutral' }; advice = 'Garder';
    }
    const thisYear = cells[endYear] ? cells[endYear].count : 0;
    return { key: g.key, cells, total, global, verdict, advice, above, judged: judged.length, thisYear };
  }).filter(r => r.total >= 2).sort((a, b) => b.global - a.global);

  return { years, rows };
}

function annualCell(ratio, count) {
  const up = ratio >= 1;
  const strength = Math.min(1, Math.abs(Math.log2(ratio || 0.01)) / 1.5);
  const opacity = 0.08 + strength * 0.62;
  const bg = hexToRgba(cssVar(up ? '--color-data-1' : '--color-data-5'), opacity);
  const isDark = opacity >= 0.4;
  const bgCol = cssVar('--color-bg');
  const textColor  = isDark ? bgCol : cssVar('--color-text');
  const countColor = isDark ? hexToRgba(bgCol, 0.75) : cssVar('--color-text-muted');
  const thin = count < MIN_RELIABLE_POSTS;
  return `<td class="heatmap-cell--value${thin ? ' heatmap-cell--thin' : ''}" style="background:${bg};color:${textColor}"` +
    `${thin ? ` title="Moins de ${MIN_RELIABLE_POSTS} posts : résultat peu fiable"` : ''}>` +
    `×${fmtDec(ratio)}<span class="heatmap-count" style="color:${countColor}">${postsLabel(count)}</span></td>`;
}

function renderAnnualMatrix(endYear) {
  const available = { humain: state.hasHumain, zone: state.hasPays };
  if (available[state.annualDim] === false) state.annualDim = 'theme';
  const dim = state.annualDim;
  document.querySelectorAll('.annual-dim-toggle').forEach(b => {
    if (b.dataset.dim in available) b.hidden = !available[b.dataset.dim];
    const on = b.dataset.dim === dim;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on);
  });
  const { years, rows } = annualGroupStats(endYear, dim);
  const box = $('annual-matrix');
  if (!rows.length) {
    box.innerHTML = `<div class="empty-state"><i data-lucide="grid-3x3" aria-hidden="true"></i>` +
      `<p class="empty-state__title">Données insuffisantes</p>` +
      `<p class="empty-state__desc">${dim === 'creneau' ? "L'heure de publication n'est pas renseignée sur ces années." : 'Pas assez de posts sur ces années.'}</p></div>`;
    return;
  }
  let hasThin = false;
  const head = `<thead><tr><th scope="col">${annualDimLabel[dim]}</th>${years.map(y => `<th scope="col">${y}</th>`).join('')}` +
    `<th scope="col">Sur ${years.length} ans</th><th scope="col">Posts</th><th scope="col">Verdict</th>` +
    `<th scope="col">Posts en ${endYear}</th><th scope="col">Piste</th></tr></thead>`;
  const body = rows.map(r => {
    const cells = years.map(y => {
      const c = r.cells[y];
      if (!c) return '<td class="heatmap-cell--empty">—</td>';
      if (c.count < MIN_RELIABLE_POSTS) hasThin = true;
      return annualCell(c.ratio, c.count);
    }).join('');
    const tip = r.judged >= 2 ? ` title="Au-dessus de la normale ${r.above} année${r.above > 1 ? 's' : ''} sur ${r.judged}"` : '';
    return `<tr><td scope="row">${escHtml(annualKeyLabel(dim, r.key))}</td>${cells}` +
      `<td><strong>×${fmtDec(r.global)}</strong></td><td>${fmt(r.total)}</td>` +
      `<td><span class="badge badge--${r.verdict.cls}"${tip}>${r.verdict.text}</span></td>` +
      `<td>${fmt(r.thisYear)}</td><td class="annual-cell--text">${r.advice}</td></tr>`;
  }).join('');
  box.innerHTML = `<table class="heatmap-table annual-matrix" aria-label="Performance par ${annualDimLabel[dim].toLowerCase()} et par année">${head}<tbody>${body}</tbody></table>` +
    (hasThin ? THIN_LEGEND : '');
}

/* ── 5 · Le taux d'engagement dit-il la vérité ? ── */
function annualEngagementGroups(endYear) {
  const from = endYear - ANNUAL_MATRIX_YEARS + 1;
  const posts = state.rawData.filter(d => yearOf(d) >= from && yearOf(d) <= endYear);
  const groups = {};
  posts.forEach(d => { if (d.media && d.media !== '—') (groups[d.media] = groups[d.media] || []).push(d); });
  return {
    from,
    rows: Object.entries(groups).map(([media, list]) => ({
      media, n: list.length,
      typ: median(list.map(d => d.impressions)),
      er:  median(list.map(d => d.tauxEngagement)),
      hc:  median(list.map(d => d.tauxEngagementHorsClics)),
      clics: median(list.map(d => d.clics)),
    })).sort((a, b) => b.n - a.n),
  };
}

function engagementInsight(rows) {
  const solid = rows.filter(r => r.n >= ANNUAL_MIN_GROUP_POSTS);
  if (solid.length < 2) return null;
  const main = solid[0];
  const inflated = [...solid].sort((a, b) => b.er - a.er)[0];
  if (inflated.media === main.media || !main.er || !main.hc) return null;
  const erRatio = inflated.er / main.er, hcRatio = inflated.hc / main.hc;
  if (erRatio < 2 || hcRatio > 1.3) return null;
  return `Le taux d'engagement de LinkedIn donne ${strong(fmtPct(inflated.er))} pour le format ${quoted(inflated.media)}, ` +
    `contre ${fmtPct(main.er)} pour ${quoted(main.media)}. Pourtant, leur engagement hors clics est proche ` +
    `(${fmtPct(inflated.hc)} contre ${fmtPct(main.hc)}) : l'écart vient surtout des clics, pas d'un public plus intéressé.`;
}

function renderAnnualEngagement(endYear) {
  const { from, rows } = annualEngagementGroups(endYear);
  const insight = engagementInsight(rows);
  $('annual-engagement-desc').innerHTML = insight ||
    `Les deux façons de mesurer l'engagement, format par format, de ${from} à ${endYear}.`;
  const body = rows.map(r => `<tr${r.n < MIN_RELIABLE_POSTS ? ' class="annual-row--thin"' : ''}><td scope="row">${escHtml(r.media)}</td><td>${fmt(r.n)}</td>` +
    `<td>${fmt(r.typ)}</td><td>${fmtPct(r.er)}</td><td><strong>${fmtPct(r.hc)}</strong></td><td>${fmt(r.clics)}</td></tr>`).join('');
  $('annual-engagement').innerHTML = `<table class="heatmap-table annual-table" aria-label="Engagement par format">` +
    `<thead><tr><th scope="col">Format (${from}–${endYear})</th><th scope="col">Posts</th><th scope="col">Impressions d'un post typique</th>` +
    `<th scope="col">Taux d'engagement LinkedIn</th><th scope="col">Engagement hors clics</th><th scope="col">Clics d'un post typique</th></tr></thead>` +
    `<tbody>${body}</tbody></table>`;
}

/* ── 6 · Objectifs : enregistrés dans ce navigateur, par année ── */
const GOAL_ROWS = [
  { key: 'posts',        label: 'Posts publiés',                 cumul: true,  step: 1,    fmt: v => fmt(v) },
  { key: 'impressions',  label: 'Impressions',                   cumul: true,  step: 1000, fmt: v => fmt(v) },
  { key: 'typique',      label: "Impressions d'un post typique", cumul: false, step: 50,   fmt: v => fmt(v) },
  { key: 'horsClics',    label: 'Engagement hors clics (%)',     cumul: false, step: 0.1,  fmt: v => fmtPct(v) },
  { key: 'commentaires', label: 'Commentaires',                  cumul: true,  step: 10,   fmt: v => fmt(v) },
  { key: 'abonnes',      label: 'Abonnés gagnés',                cumul: true,  step: 10,   fmt: v => fmt(v) },
];

function readGoals() {
  try { return JSON.parse(localStorage.getItem(GOALS_KEY) || '{}') || {}; } catch (e) { return {}; }
}

function loadGoals(year) {
  return readGoals()[year] || SUGGESTED_GOALS[year] || {};
}

function saveGoal(year, key, value) {
  const all = readGoals();
  all[year] = { ...(all[year] || SUGGESTED_GOALS[year] || {}) };
  if (value === null) delete all[year][key]; else all[year][key] = value;
  try { localStorage.setItem(GOALS_KEY, JSON.stringify(all)); } catch (e) { /* stockage indisponible */ }
}

function goalStatus(row, value, target, p) {
  if (!target || value === null || value === undefined) return null;
  /* Part de l'année écoulée : mois publiés ÷ 12 (1 si l'année est finie) */
  const elapsed = p.complete ? 1 : (p.lastMonth + 1) / 12;
  const expected = row.cumul ? target * elapsed : target;
  const ratio = expected ? value / expected : 0;
  if (p.complete || !row.cumul) {
    if (value >= target) return { text: 'Atteint', cls: 'up' };
    return ratio >= 0.95 ? { text: 'Presque', cls: 'neutral' } : { text: 'Pas atteint', cls: 'down' };
  }
  if (ratio >= 1.05) return { text: 'En avance', cls: 'up' };
  if (ratio >= 0.95) return { text: 'Dans les temps', cls: 'neutral' };
  return { text: 'En retard', cls: 'down' };
}

function renderAnnualGoals(p, m) {
  const goals = loadGoals(p.year);
  const box = $('annual-goals');
  box.innerHTML = GOAL_ROWS.map(r => {
    const target = goals[r.key];
    const value = m[r.key];
    const st = goalStatus(r, value, target, p);
    const pct = target && value !== null ? Math.max(0, Math.min(100, value / target * 100)) : 0;
    const id = `goal-${r.key}`;
    return `<div class="annual-goal">
      <div class="annual-goal__head">
        <label class="annual-goal__label" for="${id}">${r.label}</label>
        ${st ? `<span class="ts-kpi-delta ts-kpi-delta--${st.cls}">${st.text}</span>` : ''}
      </div>
      <div class="annual-goal__row">
        <span class="annual-goal__value">${value === null || value === undefined ? '—' : r.fmt(value)}</span>
        <span class="annual-goal__sep">sur</span>
        <input class="filter-group__input annual-goal__input" id="${id}" type="number" inputmode="decimal" min="0" step="${r.step}"
               data-goal="${r.key}" value="${target !== undefined ? target : ''}" aria-describedby="${id}-hint">
      </div>
      <div class="annual-goal__bar" aria-hidden="true"><span style="width:${pct}%"></span></div>
      <p class="annual-goal__hint" id="${id}-hint">${target ? `${fmtDec(pct, 0)} % de l'objectif` : 'Aucun objectif saisi'}</p>
    </div>`;
  }).join('');

  box.querySelectorAll('.annual-goal__input').forEach(input => {
    input.addEventListener('change', () => {
      const raw = input.value.trim().replace(',', '.');
      const v = raw === '' ? null : parseFloat(raw);
      saveGoal(p.year, input.dataset.goal, v === null || isNaN(v) ? null : v);
      renderAnnuel();
    });
  });
}

/* ── L'essentiel : les phrases à reprendre telles quelles ── */
function takeawaysAnnuel(p, cur, mCur, mPrev) {
  if (!cur.length) return [];
  const out = [];
  const span = p.complete ? `En ${p.year}` : `De ${periodLabel(p)} ${p.year}`;
  if (mPrev && mPrev.impressions) {
    const di = (mCur.impressions - mPrev.impressions) / mPrev.impressions * 100;
    const dp = mPrev.posts ? (mCur.posts - mPrev.posts) / mPrev.posts * 100 : 0;
    out.push(`${span}, tes posts ont fait ${strong(fmt(mCur.impressions))} impressions, ${strong(fmtSignedPct(di))} par rapport à ${p.prev}, ` +
             `avec ${postsLabel(mCur.posts)} (${fmtSignedPct(dp)}).`);
  } else {
    out.push(`${span}, tes ${postsLabel(mCur.posts)} ont fait ${strong(fmt(mCur.impressions))} impressions.`);
  }

  /* Temps forts : mois le plus fort, son meilleur post, poids des 5 meilleurs posts */
  if (cur.length >= 10) {
    const byMonth = Array(12).fill(0);
    cur.forEach(d => { byMonth[d.date.getMonth()] += d.impressions; });
    const best = byMonth.indexOf(Math.max(...byMonth));
    const share = mCur.impressions ? byMonth[best] / mCur.impressions * 100 : 0;
    const top = cur.filter(d => d.date.getMonth() === best).sort((a, b) => b.impressions - a.impressions)[0];
    const de = /^[aeiouo]/.test(MONTHS_LONG[best].normalize('NFD')) ? "d'" : 'de ';
    out.push(`Le mois ${de}${strong(MONTHS_LONG[best])} pèse ${strong(fmtDec(share, 0) + ' %')} des impressions ` +
             `(porté par ${quoted(truncate(top.publication || 'Sans titre', 50))}), et tes 5 posts les plus vus en pèsent ${strong(fmtDec(mCur.top5, 0) + ' %')}.`);
  }

  /* Ce qui marche durablement, et le thème le plus publié s'il est faible */
  const { years, rows } = annualGroupStats(p.year, 'theme');
  const strongRows = rows.filter(r => r.verdict.cls === 'success').slice(0, 3);
  if (strongRows.length) {
    const parts = strongRows.map(r => `${strong(quoted(r.key))} (×${fmtDec(r.global)})`);
    const names = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} et ${parts[parts.length - 1]}` : parts[0];
    out.push(`${strongRows.length > 1 ? 'Les thèmes' : 'Le thème'} ${names} ${strongRows.length > 1 ? 'marchent' : 'marche'} durablement : ` +
             `au-dessus de la normale presque chaque année depuis ${years[0]}.`);
  }
  const most = [...rows].sort((a, b) => b.total - a.total)[0];
  if (most && most.global < 0.9 && most.total >= ANNUAL_MIN_GROUP_POSTS) {
    out.push(`Ton thème le plus publié depuis ${years[0]}, ${quoted(most.key)} (${postsLabel(most.total)}), reste en dessous de la normale ` +
             `(${strong('×' + fmtDec(most.global))}).`);
  }

  /* Personnes visibles et zone ciblée, sur la même fenêtre de 4 ans */
  const effect = (dim, a, b) => {
    const g = annualGroupStats(p.year, dim).rows;
    const pick = keys => {
      const rel = [];
      state.rawData.filter(d => yearOf(d) >= years[0] && yearOf(d) <= p.year && keys.includes(annualDimKey(dim)(d)))
        .forEach(d => rel.push(relToYear(d)));
      return rel.length >= ANNUAL_MIN_GROUP_POSTS ? { n: rel.length, ratio: median(rel) } : null;
    };
    return g.length ? [pick(a), pick(b)] : [null, null];
  };
  if (state.hasHumain) {
    const [withP, without] = effect('humain', ['Portrait', 'Duo', 'Groupe'], ['Aucun']);
    if (withP && without && Math.abs(withP.ratio - without.ratio) >= 0.15) {
      out.push(`Les posts où l'on voit des personnes font ${strong('×' + fmtDec(withP.ratio))} un post ordinaire, ` +
               `contre ${strong('×' + fmtDec(without.ratio))} sans personne (depuis ${years[0]}).`);
    }
  }
  if (state.hasPays) {
    const [home, abroad] = effect('zone', ['Suisse'], ['Étranger']);
    if (home && abroad && Math.abs(home.ratio - abroad.ratio) >= 0.15) {
      out.push(`Les posts qui parlent de la Suisse font ${strong('×' + fmtDec(home.ratio))} un post ordinaire, ` +
               `contre ${strong('×' + fmtDec(abroad.ratio))} pour ceux qui parlent seulement de l'étranger (depuis ${years[0]}).`);
    }
  }

  if (mCur.sansCom !== null) {
    out.push(`${strong(fmtDec(mCur.sansCom, 0) + ' %')} de tes posts n'ont reçu aucun commentaire : les gens réagissent, mais discutent peu.`);
  }

  if (mCur.abonnes !== null) {
    out.push(mPrev && mPrev.abonnes !== null
      ? `Tu as gagné ${strong(fmt(mCur.abonnes))} abonnés, contre ${fmt(mPrev.abonnes)} sur la même période en ${p.prev}.`
      : `Tu as gagné ${strong(fmt(mCur.abonnes))} abonnés.`);
  }
  return out;
}

/* ═══════════════════════════════════════════════════════════════
   CONTENUS — ZONES GÉOGRAPHIQUES : où mes posts marchent-ils le mieux ?
   Chaque post est comparé au post typique de son année (relToYear) :
   on peut mélanger les années sans que la croissance du compte fausse
   le résultat. Les filtres de la barre latérale s'appliquent.
   ═══════════════════════════════════════════════════════════════ */

function geoStats(posts) {
  const best = [...posts].sort((a, b) => b.impressions - a.impressions)[0];
  return {
    n: posts.length,
    ratio: median(posts.map(relToYear)),
    typ: median(posts.map(d => d.impressions)),
    hc: median(posts.map(d => d.tauxEngagementHorsClics)),
    best,
    years: [...new Set(posts.map(d => d.date.getFullYear()))].sort((a, b) => a - b),
  };
}

const geoBestCell = st => st.best
  ? `<td class="annual-cell--text">${escHtml(truncate(st.best.publication || 'Sans titre', 34))}` +
    `<span class="annual-sub">${formatDisplayDate(st.best.date)} · ${fmt(st.best.impressions)} impressions</span></td>`
  : '<td>—</td>';

const geoYears = ys => ys.length > 1 ? `${ys[0]}–${ys[ys.length - 1]}` : String(ys[0]);

function geoEmpty(box, text) {
  box.innerHTML = `<div class="empty-state"><i data-lucide="globe" aria-hidden="true"></i>` +
    `<p class="empty-state__title">Données insuffisantes</p><p class="empty-state__desc">${text}</p></div>`;
}

/* Tableau croisé : lignes × colonnes, une case = ratio vs post typique + nombre de posts */
function geoCrossTable(boxId, posts, rowKey, rowOrder, rowLabel) {
  const box = $(boxId);
  const zones = sortByOrder([...new Set(posts.map(d => d.zone).filter(Boolean))], ZONE_ORDER);
  const rowsKeys = sortByOrder([...new Set(posts.map(rowKey).filter(k => k && k !== '—'))], rowOrder);
  if (!zones.length || !rowsKeys.length) { geoEmpty(box, 'Aucun post ne porte à la fois ces deux informations.'); return; }
  let hasThin = false;
  const head = `<thead><tr><th scope="col">${rowLabel}</th>${zones.map(z => `<th scope="col">${escHtml(z)}</th>`).join('')}</tr></thead>`;
  const body = rowsKeys.map(k => `<tr><td scope="row">${escHtml(k)}</td>` + zones.map(z => {
    const list = posts.filter(d => rowKey(d) === k && d.zone === z);
    if (!list.length) return '<td class="heatmap-cell--empty">—</td>';
    if (list.length < MIN_RELIABLE_POSTS) hasThin = true;
    return annualCell(median(list.map(relToYear)), list.length);
  }).join('') + '</tr>').join('');
  box.innerHTML = `<table class="heatmap-table" aria-label="${rowLabel} par zone">${head}<tbody>${body}</tbody></table>` + (hasThin ? THIN_LEGEND : '');
}

function renderGeo(data) {
  const posts = data.filter(d => d.zone);
  renderGeoMap(posts);

  /* Zones */
  const zonesBox = $('geo-zones');
  const zones = sortByOrder([...new Set(posts.map(d => d.zone))], ZONE_ORDER);
  if (!zones.length) {
    geoEmpty(zonesBox, "Aucun post de la sélection n'a de pays renseigné.");
  } else {
    const rows = zones.map(z => {
      const st = geoStats(posts.filter(d => d.zone === z));
      return `<tr><td scope="row">${escHtml(z)}</td>${annualCell(st.ratio, st.n)}<td>${fmt(st.typ)}</td>` +
        `<td>${fmtPct(st.hc)}</td>${geoBestCell(st)}</tr>`;
    }).join('');
    zonesBox.innerHTML = `<table class="heatmap-table annual-table" aria-label="Résultats par zone">` +
      `<thead><tr><th scope="col">Zone</th><th scope="col">Vs post typique</th><th scope="col">Impressions d'un post typique</th>` +
      `<th scope="col">Engagement hors clics</th><th scope="col">Meilleur post</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  /* Pays par pays : tableau triable (clic sur un en-tête) */
  renderGeoCountries(posts);

  geoCrossTable('geo-cross', posts.filter(d => d.humain), d => d.humain, HUMAIN_ORDER, 'Personnes visibles');
  geoCrossTable('geo-themes', posts, d => d.theme, [], 'Thème');
  renderTakeaways('geo', takeawaysGeo(posts, data));
}

const GEO_SORT_COLS = {
  pays:  (a, b) => a.c.localeCompare(b.c, 'fr'),
  n:     (a, b) => a.n - b.n,
  ratio: (a, b) => a.ratio - b.ratio,
  typ:   (a, b) => a.typ - b.typ,
  hc:    (a, b) => a.hc - b.hc,
  years: (a, b) => a.years[0] - b.years[0] || a.years.length - b.years.length,
};

function renderGeoCountries(posts) {
  const box = $('geo-countries');
  const countries = [...new Set(posts.flatMap(d => d.pays))];
  if (!countries.length) { geoEmpty(box, "Aucun pays précis n'est cité dans la sélection."); return; }
  const { col, dir } = state.geoSort;
  const mult = dir === 'asc' ? 1 : -1;
  const stats = countries.map(c => ({ c, ...geoStats(posts.filter(d => d.pays.includes(c))) }))
    .sort((a, b) => mult * GEO_SORT_COLS[col](a, b) || b.n - a.n || a.c.localeCompare(b.c, 'fr'));
  const th = (key, label) => {
    const on = key === col;
    return `<th scope="col" class="sortable${on ? ' is-sorted' : ''}" data-gsort="${key}" tabindex="0" ` +
      `aria-sort="${on ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}">${label}` +
      `<span class="sort-icon" aria-hidden="true">${on ? (dir === 'asc' ? '↑' : '↓') : '↕'}</span></th>`;
  };
  const rows = stats.map(st => `<tr${st.n < MIN_RELIABLE_POSTS ? ' class="annual-row--thin"' : ''}>` +
    `<td scope="row">${escHtml(st.c)}</td><td>${fmt(st.n)}</td>${annualCell(st.ratio, st.n)}<td>${fmt(st.typ)}</td><td>${fmtPct(st.hc)}</td>` +
    `<td>${geoYears(st.years)}</td>${geoBestCell(st)}</tr>`).join('');
  box.innerHTML = `<table class="heatmap-table annual-table geo-sortable" aria-label="Résultats par pays">` +
    `<thead><tr>${th('pays', 'Pays')}${th('n', 'Posts')}${th('ratio', 'Vs post typique')}${th('typ', "Impressions d'un post typique")}` +
    `${th('hc', 'Engagement hors clics')}${th('years', 'Années')}<th scope="col">Meilleur post</th></tr></thead><tbody>${rows}</tbody></table>`;

  const sortBy = key => {
    state.geoSort = key === col
      ? { col, dir: dir === 'asc' ? 'desc' : 'asc' }
      : { col: key, dir: key === 'pays' || key === 'years' ? 'asc' : 'desc' };
    renderGeoCountries(posts);
    const again = box.querySelector(`[data-gsort="${key}"]`);
    if (again) again.focus();
  };
  box.querySelectorAll('th[data-gsort]').forEach(el => {
    el.addEventListener('click', () => sortBy(el.dataset.gsort));
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sortBy(el.dataset.gsort); } });
  });
}

/* ── Carte du monde ──
   Fond de carte : world-atlas (Natural Earth 1:50m, noms anglais), chargé une
   seule fois depuis le CDN. Les pays du fichier sont écrits en français :
   COUNTRY_FR_TO_ATLAS fait le lien (clé = normalizeKey du nom français). */
const WORLD_ATLAS_URL = 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json';
const COUNTRY_FR_TO_ATLAS = {
  suisse: 'Switzerland', allemagne: 'Germany', autriche: 'Austria', france: 'France', italie: 'Italy',
  liechtenstein: 'Liechtenstein', espagne: 'Spain', portugal: 'Portugal', belgique: 'Belgium',
  paysbas: 'Netherlands', hollande: 'Netherlands', luxembourg: 'Luxembourg', monaco: 'Monaco',
  angleterre: 'United Kingdom', royaumeuni: 'United Kingdom', grandebretagne: 'United Kingdom', ecosse: 'United Kingdom', uk: 'United Kingdom',
  irlande: 'Ireland', islande: 'Iceland', danemark: 'Denmark', suede: 'Sweden', norvege: 'Norway', finlande: 'Finland',
  pologne: 'Poland', tchequie: 'Czechia', republiquetcheque: 'Czechia', slovaquie: 'Slovakia', hongrie: 'Hungary',
  slovenie: 'Slovenia', croatie: 'Croatia', serbie: 'Serbia', bosnie: 'Bosnia and Herz.', bosnieherzegovine: 'Bosnia and Herz.',
  montenegro: 'Montenegro', albanie: 'Albania', macedoine: 'Macedonia', macedoinedunord: 'Macedonia', kosovo: 'Kosovo',
  grece: 'Greece', bulgarie: 'Bulgaria', roumanie: 'Romania', moldavie: 'Moldova', ukraine: 'Ukraine', bielorussie: 'Belarus',
  lituanie: 'Lithuania', lettonie: 'Latvia', estonie: 'Estonia', russie: 'Russia', turquie: 'Turkey', chypre: 'Cyprus', malte: 'Malta',
  etatsunis: 'United States of America', usa: 'United States of America', amerique: 'United States of America',
  canada: 'Canada', mexique: 'Mexico', bresil: 'Brazil', argentine: 'Argentina', chili: 'Chile', colombie: 'Colombia', perou: 'Peru',
  chine: 'China', japon: 'Japan', coreedusud: 'South Korea', coree: 'South Korea', taiwan: 'Taiwan', hongkong: 'Hong Kong',
  inde: 'India', thailande: 'Thailand', vietnam: 'Vietnam', malaisie: 'Malaysia', singapour: 'Singapore', indonesie: 'Indonesia',
  philippines: 'Philippines', australie: 'Australia', nouvellezelande: 'New Zealand',
  israel: 'Israel', emiratsarabesunis: 'United Arab Emirates', emirats: 'United Arab Emirates', dubai: 'United Arab Emirates',
  arabiesaoudite: 'Saudi Arabia', qatar: 'Qatar', iran: 'Iran', egypte: 'Egypt', maroc: 'Morocco', algerie: 'Algeria', tunisie: 'Tunisia',
  afriquedusud: 'South Africa', nigeria: 'Nigeria', kenya: 'Kenya', senegal: 'Senegal', cotedivoire: "Côte d'Ivoire",
  kazakhstan: 'Kazakhstan', ouzbekistan: 'Uzbekistan', pakistan: 'Pakistan',
};
/* Pays affichés en vue « Europe » (le cadrage s'ajuste à eux) */
const EUROPE_ATLAS = new Set(['Switzerland', 'Germany', 'Austria', 'France', 'Italy', 'Liechtenstein', 'Spain', 'Portugal', 'Belgium',
  'Netherlands', 'Luxembourg', 'Monaco', 'United Kingdom', 'Ireland', 'Denmark', 'Sweden', 'Norway', 'Finland', 'Poland',
  'Czechia', 'Slovakia', 'Hungary', 'Slovenia', 'Croatia', 'Serbia', 'Bosnia and Herz.', 'Montenegro', 'Albania', 'Macedonia',
  'Kosovo', 'Greece', 'Bulgaria', 'Romania', 'Moldova', 'Ukraine', 'Belarus', 'Lithuania', 'Latvia', 'Estonia', 'Cyprus', 'Malta',
  'Andorra', 'San Marino', 'Vatican', 'Iceland']);

let worldAtlasPromise = null;
function loadWorldAtlas() {
  if (!worldAtlasPromise) {
    worldAtlasPromise = fetch(WORLD_ATLAS_URL)
      .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(topo => ChartGeo.topojson.feature(topo, topo.objects.countries).features
        .filter(f => f.properties.name !== 'Antarctica'))
      .catch(err => { worldAtlasPromise = null; throw err; });
  }
  return worldAtlasPromise;
}

/* Vue Europe : on garde les pays européens, sans leurs territoires lointains
   (Guyane, Réunion, Açores, Svalbard…) qui fausseraient le cadrage. */
const EUROPE_BOX = { w: -25, e: 45, s: 34, n: 71.5 };
let europeCache = null;
function europeFeatures(features) {
  if (europeCache && europeCache.src === features) return europeCache.list;
  const inBox = ring => {
    const lon = ring.reduce((a, p) => a + p[0], 0) / ring.length, lat = ring.reduce((a, p) => a + p[1], 0) / ring.length;
    return lon >= EUROPE_BOX.w && lon <= EUROPE_BOX.e && lat >= EUROPE_BOX.s && lat <= EUROPE_BOX.n;
  };
  const list = features.filter(f => EUROPE_ATLAS.has(f.properties.name)).map(f => {
    if (f.geometry.type !== 'MultiPolygon') return f;
    const parts = f.geometry.coordinates.filter(poly => inBox(poly[0]));
    return { ...f, geometry: { type: 'MultiPolygon', coordinates: parts } };
  }).filter(f => f.geometry.type !== 'MultiPolygon' || f.geometry.coordinates.length);
  europeCache = { src: features, list };
  return list;
}

const atlasName = fr => COUNTRY_FR_TO_ATLAS[normalizeKey(fr)] || null;

async function renderGeoMap(posts) {
  const id = 'chart-geo-map';
  const canvas = $(id), note = $('geo-map-note');
  if (!canvas) return;
  document.querySelectorAll('.geo-map-metric').forEach(b => b.classList.toggle('is-active', b.dataset.metric === state.geoMapMetric));
  document.querySelectorAll('.geo-map-area').forEach(b => b.classList.toggle('is-active', b.dataset.area === state.geoMapArea));

  if (typeof ChartGeo === 'undefined') { destroyChart(id); note.textContent = "La carte n'a pas pu se charger (connexion internet nécessaire)."; return; }
  let features;
  try { features = await loadWorldAtlas(); }
  catch (e) { destroyChart(id); note.textContent = "Le fond de carte n'a pas pu se charger (connexion internet nécessaire)."; return; }

  /* Une ligne par pays cité : les noms français regroupés derrière le même pays de la carte */
  const byAtlas = {}, unplaced = new Set();
  posts.forEach(d => d.pays.forEach(fr => {
    const a = atlasName(fr);
    if (!a) { unplaced.add(fr); return; }
    (byAtlas[a] = byAtlas[a] || { names: new Set(), posts: [] });
    byAtlas[a].names.add(fr);
    if (!byAtlas[a].posts.includes(d)) byAtlas[a].posts.push(d);
  }));
  const stats = {};
  Object.entries(byAtlas).forEach(([a, g]) => { stats[a] = { label: [...g.names].join(' / '), fr: [...g.names][0], n: g.posts.length, ratio: typicalRatio(g.posts) }; });

  const metric = state.geoMapMetric;
  const shown = state.geoMapArea === 'europe' ? europeFeatures(features) : features;
  const valueOf = s => metric === 'posts' ? s.n : s.ratio;
  const values = Object.values(stats).map(valueOf);
  const max = Math.max(...values, metric === 'posts' ? 1 : 1.5);
  const min = metric === 'posts' ? 0 : Math.min(...values, 0.5);

  const d1 = cssVar('--color-data-1'), d5 = cssVar('--color-data-5');
  const empty = cssVar('--color-bg-tertiary');
  const border = cssVar('--color-bg');

  destroyChart(id);
  state.charts[id] = new Chart(canvas.getContext('2d'), {
    type: 'choropleth',
    data: {
      labels: shown.map(f => f.properties.name),
      datasets: [{
        label: 'Pays',
        outline: shown,
        showOutline: true,
        data: shown.map(f => ({ feature: f, value: stats[f.properties.name] ? valueOf(stats[f.properties.name]) : null })),
        backgroundColor: ctx => {
          const v = ctx.raw && ctx.raw.value;
          if (v === null || v === undefined) return empty;
          if (metric === 'posts') return hexToRgba(d1, 0.15 + 0.8 * Math.max(0, Math.min(1, (v - min) / ((max - min) || 1))));
          /* Mêmes couleurs que les tableaux : bleu au-dessus d'un post typique, rouge en dessous */
          const strength = Math.min(1, Math.abs(Math.log2(v || 0.01)) / 1.5);
          return hexToRgba(v >= 1 ? d1 : d5, 0.12 + strength * 0.68);
        },
        borderColor: border,
        borderWidth: 0.5,
        hoverBorderColor: cssVar('--color-text'),
        hoverBorderWidth: 1.5,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      showOutline: true,
      onHover: (e, els) => { e.native.target.style.cursor = els.length && stats[shown[els[0].index].properties.name] ? 'pointer' : 'default'; },
      onClick: (e, els) => {
        if (!els.length) return;
        const s = stats[shown[els[0].index].properties.name];
        if (!s) return;
        $('filter-pays').value = `pays:${s.fr}`;
        applyFilters();
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipBase(),
          filter: item => item.raw && item.raw.value !== null && item.raw.value !== undefined,
          callbacks: {
            title: items => { const s = stats[shown[items[0].dataIndex].properties.name]; return s ? s.label : ''; },
            label: item => {
              const s = stats[shown[item.dataIndex].properties.name];
              return [` ${fmtX(s.ratio)} un post typique de l'année`, ` ${postsLabel(s.n)}${s.n < MIN_RELIABLE_POSTS ? ' · peu fiable' : ''}`, ' Clic : filtrer sur ce pays'];
            },
          },
        },
      },
      scales: {
        projection: { axis: 'x', projection: 'equalEarth' },
        color: { axis: 'x', display: false },
      },
    },
  });

  const placed = Object.keys(stats).length;
  note.textContent = (placed ? `${placed} pays sur la carte. Plus la couleur est foncée, ` +
      (metric === 'posts' ? 'plus tu as publié sur ce pays.' : "plus l'écart avec un post typique de l'année est grand : en bleu au-dessus, en rouge en dessous.") +
      ' Clique sur un pays pour filtrer tout le tableau de bord.' : 'Aucun pays de la sélection ne peut être placé sur la carte.') +
    (unplaced.size ? ` Non reconnus : ${[...unplaced].join(', ')}.` : '');
}

function takeawaysGeo(posts, data) {
  if (!posts.length) return [];
  const out = [];
  const group = pred => { const l = posts.filter(pred); return l.length >= MIN_GROUP_POSTS ? geoStats(l) : null; };

  const abroadShare = posts.filter(d => d.zone === 'Étranger').length / posts.length * 100;
  out.push(`${strong(fmtDec(abroadShare, 0) + ' %')} des posts de la sélection parlent seulement de l'étranger.`);

  const home = group(d => d.zone === 'Suisse'), abroad = group(d => d.zone === 'Étranger');
  if (home && abroad) {
    const close = Math.abs(home.ratio - abroad.ratio) < 0.15;
    out.push(close
      ? `Les posts qui parlent de la Suisse et ceux qui parlent seulement de l'étranger font à peu près pareil ` +
        `(${strong('×' + fmtDec(home.ratio))} contre ${strong('×' + fmtDec(abroad.ratio))} un post typique de leur année).`
      : `Un post qui parle de la Suisse fait ${strong('×' + fmtDec(home.ratio))} un post typique de son année, ` +
        `contre ${strong('×' + fmtDec(abroad.ratio))} pour un post qui parle seulement de l'étranger.`);
  }

  const solid = [...new Set(posts.flatMap(d => d.pays))]
    .filter(c => normalizeKey(c) !== HOME_COUNTRY)
    .map(c => ({ c, ...geoStats(posts.filter(d => d.pays.includes(c))) }))
    .filter(st => st.n >= MIN_RELIABLE_POSTS)
    .sort((a, b) => b.ratio - a.ratio);
  if (solid.length >= 2) {
    const top = solid[0], low = solid[solid.length - 1];
    out.push(`À l'étranger, ${strong(quoted(top.c))} marche le mieux (×${fmtDec(top.ratio)} sur ${postsLabel(top.n)}), ` +
             `${quoted(low.c)} le moins bien (×${fmtDec(low.ratio)} sur ${postsLabel(low.n)}).`);
  }

  const withP = group(d => d.zone === 'Étranger' && d.humain && d.humain !== 'Aucun');
  const noP   = group(d => d.zone === 'Étranger' && d.humain === 'Aucun');
  if (withP && noP) {
    const how = withP.ratio > noP.ratio * 1.1 ? 'aident' : withP.ratio < noP.ratio * 0.9 ? "n'aident pas" : 'changent peu';
    out.push(`À l'étranger, les visages ${how} : ×${fmtDec(withP.ratio)} avec des personnes, contre ×${fmtDec(noP.ratio)} sans personne.`);
  }
  if (posts.length < data.length) {
    out.push(`${postsLabel(data.length - posts.length)} de la sélection n'${data.length - posts.length > 1 ? 'ont' : 'a'} pas de pays renseigné et ne ${data.length - posts.length > 1 ? 'sont pas comptés' : 'est pas compté'} ici.`);
  }
  return out;
}

/* ═══════════════════════════════════════════════════════════════
   CONTENUS — PERSONNES VISIBLES : montrer des gens, ça change quoi ?
   Colonne « Humain » : Aucun, Portrait (1), Duo (2), Groupe (3 et +).
   Chaque post est comparé au post typique de son année (d.ratio) ;
   les filtres de la barre latérale s'appliquent.
   ═══════════════════════════════════════════════════════════════ */

const hasPeople = d => d.humain && d.humain !== 'Aucun';

function humStats(posts) {
  return {
    n: posts.length,
    ratio: typicalRatio(posts),
    hc: median(posts.map(d => d.tauxEngagementHorsClics)),
    com: posts.length ? sum(posts, 'commentaires') / posts.length : 0,
    commented: posts.length ? posts.filter(d => d.commentaires > 0).length / posts.length * 100 : 0,
    best: [...posts].sort((a, b) => (b.ratio || 0) - (a.ratio || 0))[0],
  };
}

const humCats = posts => sortByOrder([...new Set(posts.map(d => d.humain))], HUMAIN_ORDER);

function humEmpty(box, text) {
  box.innerHTML = `<div class="empty-state"><i data-lucide="users" aria-hidden="true"></i>` +
    `<p class="empty-state__title">Données insuffisantes</p><p class="empty-state__desc">${text}</p></div>`;
}

/* Lignes (thème ou format) × catégories de personnes : score × + nombre de posts */
function humCrossTable(boxId, posts, rowKey, rowLabel) {
  const box = $(boxId);
  if (!box) return;
  const cats = humCats(posts);
  const rows = [...new Set(posts.map(rowKey).filter(k => k && k !== '—'))]
    .map(k => ({ k, n: posts.filter(d => rowKey(d) === k).length }))
    .sort((a, b) => b.n - a.n);
  if (cats.length < 2 || !rows.length) { humEmpty(box, 'Il faut au moins deux catégories de personnes dans la sélection.'); return; }
  let hasThin = false;
  const head = `<thead><tr><th scope="col">${rowLabel}</th>${cats.map(c => `<th scope="col">${escHtml(c)}</th>`).join('')}</tr></thead>`;
  const body = rows.map(({ k }) => `<tr><td scope="row">${escHtml(k)}</td>` + cats.map(c => {
    const list = posts.filter(d => rowKey(d) === k && d.humain === c);
    if (!list.length) return '<td class="heatmap-cell--empty">—</td>';
    if (list.length < MIN_RELIABLE_POSTS) hasThin = true;
    return annualCell(typicalRatio(list), list.length);
  }).join('') + '</tr>').join('');
  box.innerHTML = `<table class="heatmap-table" aria-label="${rowLabel} par catégorie de personnes">${head}<tbody>${body}</tbody></table>` +
    (hasThin ? THIN_LEGEND : '');
}

function renderHumYearsChart(posts) {
  const id = 'chart-hum-years';
  destroyChart(id);
  const canvas = $(id);
  if (!canvas) return;
  const years = [...new Set(posts.map(d => d.date.getFullYear()))].sort((a, b) => a - b);
  const cats = humCats(posts);
  const colors = DATA_COLORS();
  const perYear = years.map(y => posts.filter(d => d.date.getFullYear() === y));
  state.charts[id] = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: years.map(y => [String(y), postsLabel(perYear[years.indexOf(y)].length)]),
      datasets: cats.map((c, i) => ({
        label: c,
        data: perYear.map(list => list.length ? list.filter(d => d.humain === c).length / list.length * 100 : 0),
        backgroundColor: colors[i % colors.length],
        borderSkipped: false,
      })),
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: items => String(years[items[0].dataIndex]),
            label: ctx => {
              const list = perYear[ctx.dataIndex];
              const n = list.filter(d => d.humain === ctx.dataset.label).length;
              return ` ${ctx.dataset.label} : ${fmtDec(ctx.raw, 0)} % (${postsLabel(n)})`;
            },
          },
        },
      },
      scales: {
        x: { ...scaleX({ ticks: { maxRotation: 0 } }), stacked: true },
        y: { ...scaleY({ beginAtZero: true, ticks: { callback: v => `${v} %` } }), max: 100, stacked: true },
      },
    },
  });
}

function renderHumExamples(posts) {
  const box = $('hum-examples');
  if (!box) return;
  const cats = humCats(posts);
  if (!cats.length) { humEmpty(box, "Aucun post de la sélection n'a la colonne « Humain » remplie."); return; }
  const line = d => `<tr><td scope="row">${escHtml(truncate(d.publication || 'Sans titre', 45))}` +
    `<span class="annual-sub">${[formatDisplayDate(d.date), d.theme !== '—' && d.theme, d.media !== '—' && d.media, placeLabel(d)].filter(Boolean).map(escHtml).join(' · ')}</span></td>` +
    `<td>${fmt(d.impressions)}</td><td><strong>${fmtX(d.ratio || 0)}</strong></td></tr>`;
  box.innerHTML = `<div class="annual-topflop-grid">` + cats.map(c => {
    const top = posts.filter(d => d.humain === c).sort((a, b) => (b.ratio || 0) - (a.ratio || 0)).slice(0, 3);
    return `<div><p class="annual-list-title">${escHtml(c)}</p>` +
      `<table class="heatmap-table annual-table annual-topflop"><thead><tr><th scope="col">Post</th><th scope="col">Impressions</th>` +
      `<th scope="col">Vs post typique</th></tr></thead><tbody>${top.map(line).join('')}</tbody></table></div>`;
  }).join('') + `</div>`;
}

function renderHumains(data) {
  const posts = data.filter(d => d.humain);

  const catsBox = $('hum-cats');
  const cats = humCats(posts);
  if (!cats.length) {
    humEmpty(catsBox, "Aucun post de la sélection n'a la colonne « Humain » remplie.");
  } else {
    const row = (label, st, extra = '') => `<tr${extra}><td scope="row">${label}</td>${annualCell(st.ratio, st.n)}` +
      `<td>${fmtPct(st.hc)}</td><td>${fmtDec(st.com)}</td><td>${fmtDec(st.commented, 0)} %</td>${geoBestCell(st.best ? { best: st.best } : {})}</tr>`;
    let rows = cats.map(c => row(escHtml(c), humStats(posts.filter(d => d.humain === c)))).join('');
    const withP = posts.filter(hasPeople), noP = posts.filter(d => d.humain === 'Aucun');
    if (withP.length && noP.length && cats.length > 2) {
      rows += row('<strong>Avec des personnes</strong>', humStats(withP), ' class="annual-row--selected"');
    }
    catsBox.innerHTML = `<table class="heatmap-table annual-table" aria-label="Résultats par catégorie de personnes visibles">` +
      `<thead><tr><th scope="col">Personnes</th><th scope="col">Vs post typique</th><th scope="col">Engagement hors clics</th>` +
      `<th scope="col">Commentaires par post</th><th scope="col">Posts commentés</th><th scope="col">Meilleur post</th></tr></thead>` +
      `<tbody>${rows}</tbody></table>`;
  }

  humCrossTable('hum-themes', posts, d => d.theme, 'Thème');
  humCrossTable('hum-formats', posts, d => d.media, 'Format');
  renderHumYearsChart(posts);
  renderHumExamples(posts);
  renderTakeaways('humains', takeawaysHumains(posts, data));
}

function takeawaysHumains(posts, data) {
  if (!posts.length) return [];
  const out = [];
  const withP = posts.filter(hasPeople), noP = posts.filter(d => d.humain === 'Aucun');

  if (withP.length >= MIN_GROUP_POSTS && noP.length >= MIN_GROUP_POSTS) {
    const a = humStats(withP), b = humStats(noP);
    out.push(Math.abs(a.ratio - b.ratio) < 0.1
      ? `Montrer des personnes ne change presque rien à la portée : ${strong(fmtX(a.ratio))} un post typique de l'année avec des personnes, ${strong(fmtX(b.ratio))} sans.`
      : `Les posts où l'on voit des personnes font ${strong(fmtX(a.ratio))} un post typique de leur année, ` +
        `contre ${strong(fmtX(b.ratio))} sans personne.`);
    if (Math.abs(a.commented - b.commented) >= 5) {
      out.push(`${strong(fmtDec(a.commented, 0) + ' %')} des posts avec des personnes reçoivent au moins un commentaire, ` +
               `contre ${fmtDec(b.commented, 0)} % sans personne.`);
    }
  }

  const solid = humCats(posts).map(c => ({ c, ...humStats(posts.filter(d => d.humain === c)) }))
    .filter(st => st.n >= MIN_GROUP_POSTS).sort((x, y) => y.ratio - x.ratio);
  if (solid.length >= 2) {
    const top = solid[0], low = solid[solid.length - 1];
    if (top.ratio - low.ratio >= 0.15) out.push(`${strong(quoted(top.c))} marche le mieux (${fmtX(top.ratio)} sur ${postsLabel(top.n)}), ` +
             `${quoted(low.c)} le moins bien (${fmtX(low.ratio)} sur ${postsLabel(low.n)}).`);
  }

  /* Thème où les visages font la plus grande différence */
  const themes = [...new Set(posts.map(d => d.theme).filter(t => t && t !== '—'))].map(t => {
    const w = withP.filter(d => d.theme === t), o = noP.filter(d => d.theme === t);
    return w.length >= MIN_RELIABLE_POSTS && o.length >= MIN_RELIABLE_POSTS
      ? { t, w: typicalRatio(w), o: typicalRatio(o) } : null;
  }).filter(Boolean).sort((x, y) => (y.w - y.o) - (x.w - x.o));
  if (themes.length && themes[0].w > themes[0].o * 1.1) {
    out.push(`C'est pour le thème ${strong(quoted(themes[0].t))} que les visages font la plus grande différence ` +
             `(${fmtX(themes[0].w)} avec des personnes, contre ${fmtX(themes[0].o)} sans).`);
  }

  const years = [...new Set(posts.map(d => d.date.getFullYear()))].sort((x, y) => x - y);
  if (years.length >= 2) {
    const share = y => { const l = posts.filter(d => d.date.getFullYear() === y); return l.filter(hasPeople).length / l.length * 100; };
    const f = years[0], l = years[years.length - 1];
    out.push(`On voit des personnes sur ${strong(fmtDec(share(l), 0) + ' %')} des posts en ${l}, contre ${fmtDec(share(f), 0)} % en ${f}.`);
  }

  if (posts.length < data.length) {
    const miss = data.length - posts.length;
    out.push(`${postsLabel(miss)} de la sélection n'${miss > 1 ? 'ont' : 'a'} pas la colonne « Humain » remplie et ne ${miss > 1 ? 'sont pas comptés' : 'est pas compté'} ici.`);
  }
  return out;
}

/* ═══════════════════════════════════════════════════════════════
   TAB — ABONNÉS
   ═══════════════════════════════════════════════════════════════ */

/* Relevé du même mois, un an plus tôt, dans tout l'historique : { date, abonnes, diff, pct } */
function yearAgoComparison(point) {
  const key = `${point.date.getFullYear() - 1}-${point.date.getMonth()}`;
  const ref = state.subscriberData.find(d => `${d.date.getFullYear()}-${d.date.getMonth()}` === key);
  if (!ref || ref.abonnes <= 0) return null;
  const diff = point.abonnes - ref.abonnes;
  return { date: ref.date, abonnes: ref.abonnes, diff, pct: diff / ref.abonnes * 100 };
}

/* Relevés d'abonnés de la période : seul le filtre de dates s'applique,
   thème et format ne changent pas le nombre d'abonnés du compte. */
function filteredSubscriberData() {
  const { dateFrom, dateTo } = state.filters;
  return state.subscriberData.filter(d =>
    (!dateFrom || d.date >= dateFrom) && (!dateTo || d.date <= dateTo));
}

function renderAbonnesPanel() {
  const data = filteredSubscriberData();
  const empty   = $('abonnes-empty');
  const content = $('abonnes-content');

  if (!data || data.length === 0) {
    empty.hidden   = false;
    content.hidden = true;
    return;
  }
  empty.hidden   = true;
  content.hidden = false;

  /* Thème et format filtrent les posts, jamais les abonnés : le dire */
  const { theme, media } = state.filters;
  const filteredOn = [theme && `le thème « ${theme} »`, media && `le format « ${media} »`].filter(Boolean);
  $('abonnes-filter-note').hidden = filteredOn.length === 0;
  if (filteredOn.length) {
    $('abonnes-filter-note-text').textContent =
      `Filtre actif sur ${filteredOn.join(' et ')} : les abonnés restent ceux de tout le compte. ` +
      `L'indice de visibilité et les affichages pour gagner un abonné ne comptent que les posts filtrés.`;
  }

  /* Format mois court : "janv. 25" */
  const fmtMois = d => d.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' });

  /* ── KPIs ── */
  const first   = data[0];
  const last    = data[data.length - 1];
  const gainAbs = last.abonnes - first.abonnes;
  const gainPct = first.abonnes > 0 ? (gainAbs / first.abonnes) * 100 : 0;

  /* Gain moyen mensuel (chaque relevé = 1 mois) */
  const deltas   = data.slice(1).map((d, i) => d.abonnes - data[i].abonnes);
  const avgGain  = deltas.length > 0 ? deltas.reduce((a, b) => a + b, 0) / deltas.length : 0;

  const setAbKPI = (cardId, value, sub) => {
    $(cardId).querySelector('.kpi-card__value').textContent = value;
    const subEl = $(cardId + '-sub');
    if (subEl) subEl.textContent = sub || '';
  };

  /* ── Hero ── */
  $('ab-hero-count').textContent     = fmt(last.abonnes);
  const gainEl                       = $('ab-hero-gain');
  gainEl.textContent                 = (gainAbs >= 0 ? '+' : '') + fmt(gainAbs) + ' abonnés';
  gainEl.style.color                 = gainAbs >= 0 ? cssVar('--color-success') : cssVar('--color-error');
  $('ab-hero-gain-sub').textContent  = `depuis ${fmtMois(first.date)} · ${data.length} relevés`;

  /* Sur un an : relevé du même mois l'année précédente, cherché dans tout
     l'historique (il peut précéder la période filtrée) */
  const yoy = yearAgoComparison(last);
  $('ab-hero-yoy').hidden = !yoy;
  if (yoy) {
    $('ab-hero-yoy').innerHTML = `Sur un an : <strong>${yoy.diff >= 0 ? '+' : '−'}${fmt(Math.abs(yoy.diff))} abonnés</strong> ` +
      `(${fmtSignedPct(yoy.pct)}) par rapport à ${yoy.date.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })} (${fmt(yoy.abonnes)})`;
  }

  setAbKPI('kpi-ab-pct',
    fmtSignedPct(gainPct),
    `Depuis le premier relevé (${fmtMois(first.date)})`);
  /* Croissance mensuelle en % — le même gain absolu pèse moins à mesure que
     le compte grossit : seul le taux dit si la dynamique tient. Médiane pour
     qu'un mois de campagne ne suffise pas à embellir toute la période. */
  const growth    = buildMonthlyGrowthSeries(data);
  const growthPct = growth.filter(g => g !== null).map(g => g.pct);
  if (growthPct.length > 0) {
    setAbKPI('kpi-ab-avg',
      fmtSignedPct(median(growthPct)),
      `Mois typique · dernier mois : ${fmtSignedPct(growthPct[growthPct.length - 1])} · en moyenne ${avgGain >= 0 ? '+' : ''}${fmt(Math.round(avgGain))} abonnés par mois`);
  } else {
    setAbKPI('kpi-ab-avg', '—', 'Il faut au moins deux relevés');
  }

  /* ── KPIs croisés publications / abonnés ── */
  const postData = state.filteredData;
  const totalImpressions = postData.reduce((a, d) => a + d.impressions, 0);

  /* ── Ratio portée / audience ──
     Jointure des deux feuilles : pour chaque relevé d'abonnés, la médiane des
     impressions des publications du même mois, rapportée au total d'abonnés.
     La médiane (et non la moyenne) évite qu'un post viral isolé ne fasse
     passer un mois ordinaire pour un bon mois. */
  const reachSeries = buildReachRatioSeries(data, postData);
  const ratioPoints = reachSeries.filter(r => r.ratio !== null);

  if (ratioPoints.length > 0) {
    const lastPoint  = ratioPoints[ratioPoints.length - 1];
    const medianRatio = median(ratioPoints.map(r => r.ratio));
    setAbKPI('kpi-ab-ratio',
      fmtPct(lastPoint.ratio),
      `${fmtMois(lastPoint.date)} : post typique de ${fmt(lastPoint.medImp)} impressions pour ${fmt(lastPoint.abonnes)} abonnés · mois typique : ${fmtPct(medianRatio)}`);
  } else {
    setAbKPI('kpi-ab-ratio', '—',
      'Aucun mois n\'a à la fois des publications et un relevé d\'abonnés');
  }

  const convCost = gainAbs > 0 ? Math.round(totalImpressions / gainAbs) : null;
  setAbKPI('kpi-ab-conversion',
    convCost !== null ? fmtK(convCost) : '—',
    convCost !== null
      ? `Impressions de la période ÷ abonnés gagnés`
      : `Aucune croissance sur la période`);

  /* ── Graphique combiné (évolution + variations) ── */
  renderAbonnesCombined(data, deltas, growth);

  /* ── Portée médiane × ratio portée/audience ── */
  renderPorteeAudience(reachSeries);

  /* ── Bubble : volume impressions × abonnés par mois ── */
  renderAbonnesOverlay(data, postData);

  renderTakeaways('audience', takeawaysAudience(data, postData));
}


/**
 * Croissance d'un relevé d'abonnés au suivant, en %.
 * Retourne un tableau aligné sur subData (null pour le premier relevé) :
 *   { pct, months }
 * Quand deux relevés sont espacés de plus d'un mois (relevé manquant), le taux
 * est ramené à son équivalent mensuel composé, pour rester comparable aux
 * autres mois au lieu d'apparaître comme un pic.
 */
function buildMonthlyGrowthSeries(subData) {
  return subData.map((d, i) => {
    if (i === 0) return null;
    const prev = subData[i - 1];
    if (prev.abonnes <= 0) return null;
    const months = Math.max(1,
      (d.date.getFullYear() - prev.date.getFullYear()) * 12 + (d.date.getMonth() - prev.date.getMonth()));
    const pct = (Math.pow(d.abonnes / prev.abonnes, 1 / months) - 1) * 100;
    return { pct, months };
  });
}


/**
 * Croise les relevés d'abonnés avec les publications du même mois.
 * Retourne une entrée par relevé, dans l'ordre chronologique :
 *   { date, abonnes, medImp, ratio, count }
 * medImp / ratio valent null pour les mois sans publication — le graphique
 * laisse alors un trou plutôt que de tracer un zéro trompeur.
 */
function buildReachRatioSeries(subData, postData) {
  const monthKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

  const impsByMonth = {};
  postData.forEach(d => {
    const k = monthKey(d.date);
    (impsByMonth[k] = impsByMonth[k] || []).push(d.impressions);
  });

  return subData.map(d => {
    const imps   = impsByMonth[monthKey(d.date)] || [];
    const medImp = imps.length > 0 ? median(imps) : null;
    const ratio  = (medImp !== null && d.abonnes > 0) ? (medImp / d.abonnes) * 100 : null;
    return { date: d.date, abonnes: d.abonnes, medImp, ratio, count: imps.length };
  });
}


function renderPorteeAudience(reachSeries) {
  destroyChart('chart-portee-audience');
  if (!$('chart-portee-audience')) return;

  const fmtMois  = d => d.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' });
  const [c1, c2] = DATA_COLORS();

  const labels    = reachSeries.map(r => fmtMois(r.date));
  const medImpVals = reachSeries.map(r => r.medImp);
  const ratioVals  = reachSeries.map(r => r.ratio);

  state.charts['chart-portee-audience'] = new Chart($('chart-portee-audience'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Impressions (post typique)',
          type: 'bar',
          data: medImpVals,
          backgroundColor: c1,
          borderRadius: 4,
          borderSkipped: false,
          yAxisID: 'y',
          order: 2,
        },
        {
          label: 'Indice de visibilité',
          type: 'line',
          data: ratioVals,
          borderColor: c2,
          backgroundColor: 'transparent',
          borderWidth: 2.5,
          pointRadius: 3,
          pointHoverRadius: 5,
          pointBackgroundColor: c2,
          fill: false,
          tension: 0.3,
          spanGaps: true,
          yAxisID: 'y1',
          order: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: items => items[0].label,
            label: (ctx) => {
              const r = reachSeries[ctx.dataIndex];
              if (ctx.dataset.yAxisID === 'y1') {
                return r.ratio === null ? null : `Indice de visibilité : ${fmtPct(r.ratio)}`;
              }
              if (r.medImp === null) return 'Aucune publication ce mois';
              return `Post typique : ${fmt(r.medImp)} impressions (${r.count} publication${r.count > 1 ? 's' : ''})`;
            },
            afterBody: (items) => {
              const r = reachSeries[items[0].dataIndex];
              return `Abonnés : ${fmt(r.abonnes)}`;
            },
          },
        },
      },
      scales: {
        x: scaleX({ ticks: { maxRotation: 30, maxTicksLimit: 18 } }),
        y: {
          ...scaleY({ ticks: { callback: v => fmtK(v) } }),
          position: 'left',
          title: { display: true, text: 'Impressions (post typique)', color: C.muted(), font: { size: 11 } },
        },
        y1: {
          position: 'right',
          grid:   { display: false },
          border: { display: false },
          ticks:  { color: C.muted(), font: { size: 11 }, callback: v => `${Math.round(v)} %` },
          beginAtZero: true,
          title: { display: true, text: 'Indice de visibilité', color: C.muted(), font: { size: 11 } },
        },
      },
    },
  });
}


function renderAbonnesCombined(subData, deltas, growth) {
  destroyChart('chart-abonnes-combined');
  if (!$('chart-abonnes-combined')) return;

  const fmtMois    = d => d.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' });
  const [c1, c2]   = DATA_COLORS();
  const errorColor = cssVar('--color-error');
  const pctMode    = state.aboDeltaMode === 'pct';

  const labels      = subData.map(d => fmtMois(d.date));
  const abonneVals  = subData.map(d => d.abonnes);
  /* Les deltas ont un élément de moins — on aligne en décalant d'un mois */
  const absVals     = [null, ...deltas];
  const deltaVals   = pctMode ? growth.map(g => g === null ? null : g.pct) : absVals;
  const deltaColors = deltaVals.map(v => v === null ? 'transparent' : v >= 0 ? c1 : errorColor);

  state.charts['chart-abonnes-combined'] = new Chart($('chart-abonnes-combined'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: pctMode ? 'Croissance mensuelle' : 'Variation mensuelle',
          type: 'bar',
          data: deltaVals,
          backgroundColor: deltaColors,
          borderRadius: 4,
          borderSkipped: false,
          yAxisID: 'y',
          order: 2,
        },
        {
          label: 'Abonnés',
          type: 'line',
          data: abonneVals,
          borderColor: c2,
          backgroundColor: hexToRgba(c2, 0.08),
          borderWidth: 2.5,
          pointRadius: 3,
          pointHoverRadius: 5,
          pointBackgroundColor: c2,
          fill: false,
          tension: 0.3,
          yAxisID: 'y1',
          order: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legendSpec('top', 'end'),
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: items => items[0].label,
            afterBody: items => {
              const yoy = yearAgoComparison(subData[items[0].dataIndex]);
              return yoy ? `Il y a un an : ${fmt(yoy.abonnes)} (${fmtSignedPct(yoy.pct)})` : [];
            },
            label: ctx => {
              if (ctx.dataset.label === 'Abonnés') return `Abonnés : ${fmt(ctx.raw)}`;
              if (ctx.raw === null) return null;
              const abs = absVals[ctx.dataIndex];
              const absStr = `${abs >= 0 ? '+' : '−'}${fmt(Math.abs(abs))} abonnés`;
              if (!pctMode) return `Variation : ${absStr}`;
              const g = growth[ctx.dataIndex];
              return g.months > 1
                ? `Croissance : ${fmtSignedPct(g.pct)} / mois (${absStr} sur ${g.months} mois)`
                : `Croissance : ${fmtSignedPct(g.pct)} (${absStr})`;
            },
          },
        },
      },
      scales: {
        x: scaleX({ ticks: { maxRotation: 30, maxTicksLimit: 18 } }),
        y: {
          ...scaleY({ ticks: { callback: v => pctMode
            ? (v > 0 ? '+' : '') + v.toFixed(1).replace('.', ',') + ' %'
            : (v > 0 ? '+' : '') + fmt(v) } }),
          position: 'left',
          title: { display: true, text: pctMode ? 'Croissance / mois' : 'Variation / mois', color: C.muted(), font: { size: 11 } },
        },
        y1: {
          position: 'right',
          grid:   { display: false },
          border: { display: false },
          ticks:  { color: C.muted(), font: { size: 11 }, callback: v => fmt(v) },
          beginAtZero: false,
          title: { display: true, text: 'Total abonnés', color: C.muted(), font: { size: 11 } },
        },
      },
    },
  });
}

function renderAbonnesOverlay(subData, postData) {
  destroyChart('chart-abonnes-overlay');
  if (!$('chart-abonnes-overlay')) return;

  /* Agréger les impressions des posts par mois */
  const monthKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const impByMonth = {};
  postData.forEach(d => {
    const k = monthKey(d.date);
    impByMonth[k] = (impByMonth[k] || 0) + d.impressions;
  });

  const fmtMois = d => d.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' });

  /* Radius normalisé avec racine carrée pour ne pas écraser les petites valeurs */
  const impressions = subData.map(d => impByMonth[monthKey(d.date)] || 0);
  const maxImp = Math.max(...impressions, 1);
  const toRadius = imp => 5 + Math.sqrt(imp / maxImp) * 26;

  const bubbleData = subData.map((d, i) => ({
    x:           i,
    y:           d.abonnes,
    r:           toRadius(impressions[i]),
    label:       fmtMois(d.date),
    impressions: impressions[i],
  }));

  const [c1] = DATA_COLORS();
  /* Couleur de chaque bulle : plus foncée = plus d'impressions */
  const bubbleColors = bubbleData.map(b =>
    hexToRgba(c1, 0.25 + 0.65 * Math.sqrt((b.impressions || 0) / maxImp))
  );

  state.charts['chart-abonnes-overlay'] = new Chart($('chart-abonnes-overlay'), {
    type: 'bubble',
    data: {
      datasets: [{
        label: 'Mois',
        data: bubbleData,
        backgroundColor: bubbleColors,
        borderColor: bubbleColors.map(c => c.replace(/[\d.]+\)$/, '0.9)')),
        borderWidth: 1,
        hoverBorderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      interaction: { mode: 'nearest', intersect: true },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipBase(),
          callbacks: {
            title: () => '',
            label: ctx => {
              const b = ctx.raw;
              return [
                `  ${b.label}`,
                `  Abonnés : ${fmt(b.y)}`,
                `  Impressions ce mois : ${b.impressions > 0 ? fmt(b.impressions) : '—'}`,
              ];
            },
          },
        },
      },
      scales: {
        x: {
          type: 'linear',
          grid:   { color: C.dataGrid(), drawTicks: false },
          border: { display: false },
          min: -0.5,
          max: subData.length - 0.5,
          ticks: {
            color: C.muted(),
            font: { size: 11 },
            maxRotation: 30,
            callback: (v) => {
              const i = Math.round(v);
              return subData[i] ? fmtMois(subData[i].date) : '';
            },
            stepSize: 1,
          },
        },
        y: {
          grid:   { color: C.dataGrid(), drawTicks: false },
          border: { display: false },
          ticks:  { color: C.muted(), font: { size: 11 }, callback: v => fmt(v) },
          title: { display: true, text: 'Abonnés', color: C.muted(), font: { size: 11 } },
        },
      },
    },
  });
}




/* ═══════════════════════════════════════════════════════════════
   AIDE INTÉGRÉE — « À retenir », glossaire, visite guidée, infobulles
   ═══════════════════════════════════════════════════════════════ */

/* ── À retenir ──
   2 ou 3 phrases factuelles par onglet, calculées sur la période filtrée.
   Une comparaison n'est formulée qu'entre groupes d'au moins MIN_GROUP_POSTS
   posts : en deçà, l'écart reflète quelques posts, pas une tendance (même
   seuil que les classements et « posts originaux vs relayés »). */
const MIN_GROUP_POSTS = 5;
const JOURS_LONGS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

function renderTakeaways(key, items) {
  const box = $(`takeaways-${key}`);
  if (!box) return;
  const list = items.filter(Boolean);
  box.hidden = list.length === 0;
  box.querySelector('.takeaways__list').innerHTML = list.map(t => `<li>${t}</li>`).join('');
}

const strong     = v => `<strong>${v}</strong>`;
const typicalImp = posts => median(posts.map(p => p.impressions));
/* Score « × » d'un groupe : médiane des scores de ses posts (impressions ÷ post typique de leur année) */
const typicalRatio = posts => median(posts.map(p => p.ratio || 0));
const fmtX = v => `×${fmtDec(v)}`;
const postTitle  = post => `« ${escHtml(truncate(post.publication || 'Sans titre', 70))} »`;

/* Groupes d'au moins MIN_GROUP_POSTS posts selon une clé : [{ key, posts }] */
function reliableGroups(data, keyFn) {
  const map = {};
  data.forEach(d => {
    const k = keyFn(d);
    if (k === null || k === undefined || k === '—') return;
    (map[k] = map[k] || []).push(d);
  });
  return Object.entries(map)
    .filter(([, posts]) => posts.length >= MIN_GROUP_POSTS)
    .map(([key, posts]) => ({ key, posts }));
}

/* « vus 14 % de plus / de moins que… », « à peu près autant que… » */
function compareWords(value, ref) {
  const diff = ref ? (value - ref) / ref * 100 : 0;
  if (Math.abs(diff) <= 5) return null;
  return `${strong(fmtDec(Math.abs(diff), 0) + ' %')} de ${diff > 0 ? 'plus' : 'moins'}`;
}

function takeawaysBilan(data) {
  if (data.length === 0) return [];
  const out = [`Un post typique est affiché ${strong(fmt(typicalImp(data)))} fois, pour un engagement hors clics de ` +
               `${strong(fmtPct(median(data.map(d => d.tauxEngagementHorsClics))))}.`];
  if (data.length >= 2 * MIN_GROUP_POSTS) {
    const sorted = [...data].sort((a, b) => a.date - b.date);
    const mid = Math.floor(sorted.length / 2);
    const words = compareWords(typicalImp(sorted.slice(mid)), typicalImp(sorted.slice(0, mid)));
    out.push(words
      ? `Tes posts les plus récents de la période sont vus ${words} que les plus anciens.`
      : 'Tes posts les plus récents de la période sont vus à peu près autant que les plus anciens.');
  }
  const top = [...data].sort((a, b) => b.impressions - a.impressions)[0];
  out.push(`Ton post le plus vu : ${postTitle(top)}, avec ${strong(fmt(top.impressions))} impressions (${formatDisplayDate(top.date)}).`);
  return out;
}

function takeawaysAudience(sub, postData) {
  if (sub.length < 2) return [];
  const first = sub[0], last = sub[sub.length - 1];
  const gain  = last.abonnes - first.abonnes;
  const pct   = first.abonnes > 0 ? gain / first.abonnes * 100 : 0;
  const since = first.date.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const out = [`Tu as ${gain >= 0 ? 'gagné' : 'perdu'} ${strong(fmt(Math.abs(gain)))} abonnés depuis ${since} (${strong(fmtSignedPct(pct))}).`];

  const yoy = yearAgoComparison(last);
  if (yoy) out.push(`Sur un an, ton audience a évolué de ${strong(fmtSignedPct(yoy.pct))} (${yoy.diff >= 0 ? '+' : '−'}${fmt(Math.abs(yoy.diff))} abonnés).`);

  const growth = buildMonthlyGrowthSeries(sub).filter(g => g !== null).map(g => g.pct);
  if (growth.length) out.push(`Un mois typique fait évoluer ton audience de ${strong(fmtSignedPct(median(growth)))}.`);

  const points = buildReachRatioSeries(sub, postData).filter(r => r.ratio !== null);
  if (points.length >= 3) {
    const lastPt = points[points.length - 1];
    const typ    = median(points.map(r => r.ratio));
    const diff   = typ ? (lastPt.ratio - typ) / typ * 100 : 0;
    const where  = Math.abs(diff) <= 5 ? 'proche de' : diff > 0 ? 'au-dessus de' : 'en dessous de';
    const month  = lastPt.date.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    out.push(`En ${month}, ton indice de visibilité est de ${strong(fmtPct(lastPt.ratio))}, ${where} ton mois typique (${fmtPct(typ)}).`);
  }
  return out;
}

function takeawaysPublications(data) {
  const out = [];
  if (data.length >= 10) {
    const imps  = data.map(d => d.impressions).sort((a, b) => b - a);
    const n     = Math.max(1, Math.round(imps.length / 10));
    const total = imps.reduce((a, b) => a + b, 0);
    const share = total ? imps.slice(0, n).reduce((a, b) => a + b, 0) / total * 100 : 0;
    out.push(n === 1
      ? `Ton post le plus vu (10 % de tes posts) totalise ${strong(fmtDec(share, 0) + ' %')} de tes impressions.`
      : `Tes ${n} posts les plus vus (10 % de tes posts) totalisent ${strong(fmtDec(share, 0) + ' %')} de tes impressions.`);
  }
  /* Le plus engageant parmi les posts assez vus : un taux calculé sur quelques
     dizaines d'affichages se gonfle trop facilement. */
  const wellSeen = data.filter(d => d.impressions >= typicalImp(data));
  if (wellSeen.length >= 2) {
    const best = [...wellSeen].sort((a, b) => b.tauxEngagementHorsClics - a.tauxEngagementHorsClics)[0];
    out.push(`Parmi tes posts vus au moins autant qu'un post typique, le plus engageant est ${postTitle(best)} (${strong(fmtPct(best.tauxEngagementHorsClics))}).`);
  }
  return out;
}

function takeawaysContenus(data) {
  const out = [];
  const formats = reliableGroups(data, d => d.media)
    .map(g => ({ ...g, typ: typicalRatio(g.posts) })).sort((a, b) => b.typ - a.typ);
  if (formats.length >= 2) {
    const best = formats[0], worst = formats[formats.length - 1];
    out.push(`Les posts au format ${strong(escHtml(best.key))} sont les plus vus : ${strong(fmtX(best.typ))} un post typique de leur année, ` +
             `contre ${fmtX(worst.typ)} au format ${escHtml(worst.key)}.`);
  }
  const themes = reliableGroups(data, d => d.theme)
    .map(g => ({ ...g, eng: avg(g.posts, 'tauxEngagementHorsClics') })).sort((a, b) => b.eng - a.eng);
  if (themes.length >= 2) {
    out.push(`Le thème ${strong('« ' + escHtml(themes[0].key) + ' »')} engage le plus : ${strong(fmtPct(themes[0].eng))} ` +
             `en moyenne sur ${postsLabel(themes[0].posts.length)}.`);
    const most = [...themes].sort((a, b) => b.posts.length - a.posts.length)[0];
    if (most.key !== themes[0].key) {
      const all  = avg(data, 'tauxEngagementHorsClics');
      const diff = all ? (most.eng - all) / all : 0;
      const how  = Math.abs(diff) <= 0.05 ? 'autant que' : diff > 0 ? 'plus que' : 'moins que';
      out.push(`Ton thème le plus publié, « ${escHtml(most.key)} » (${postsLabel(most.posts.length)}), engage ${how} ` +
               `l'ensemble de tes posts (${fmtPct(most.eng)} contre ${fmtPct(all)}).`);
    }
  }
  if (!out.length) out.push(`Pas encore assez de posts par format ou par thème (au moins ${MIN_GROUP_POSTS} chacun) pour les comparer de façon fiable.`);
  return out;
}

function takeawaysReactions(data) {
  if (data.length === 0) return [];
  const out = [];
  const imp = sum(data, 'impressions');
  if (imp > 0) out.push(`Pour 1 000 affichages, tes posts reçoivent ${strong(fmtDec(sum(data, 'reactions') / imp * 1000))} réactions.`);
  const inter = sum(data, 'interactions');
  if (inter > 0) {
    const deep = (sum(data, 'commentaires') + sum(data, 'republis')) / inter * 100;
    out.push(`Commentaires et republications représentent ${strong(fmtDec(deep, 0) + ' %')} de tes interactions ; ` +
             `le reste, ce sont des réactions (« j'aime »…).`);
  }
  const zero = data.filter(d => d.commentaires === 0).length;
  out.push(`${strong(fmtDec(zero / data.length * 100, 0) + ' %')} de tes posts n'ont reçu aucun commentaire.`);
  return out;
}

function takeawaysCalendrier(data) {
  if (data.length === 0) return [];
  const out = [];
  const sorted = [...data].sort((a, b) => a.date - b.date);
  const f = sorted[0].date, l = sorted[sorted.length - 1].date;
  const months = (l.getFullYear() - f.getFullYear()) * 12 + l.getMonth() - f.getMonth() + 1;
  const active = new Set(data.map(d => `${d.date.getFullYear()}-${d.date.getMonth()}`)).size;
  const perMonth = data.length / months;
  out.push(`Tu publies en moyenne ${strong(fmtDec(perMonth))} post${perMonth >= 2 ? 's' : ''} par mois` +
           (months > active ? ` ; ${months - active} mois sur ${months} ${months - active > 1 ? "n'ont" : "n'a"} eu aucune publication.` : ', sans aucun mois vide.'));

  const days = reliableGroups(data, d => d.date.getDay())
    .map(g => ({ ...g, typ: typicalRatio(g.posts) })).sort((a, b) => b.typ - a.typ);
  if (days.length >= 2) {
    const last = days[days.length - 1];
    out.push(`Le ${strong(JOURS_LONGS[days[0].key])} est ton meilleur jour : un post publié ce jour-là fait ${strong(fmtX(days[0].typ))} un post typique de son année ` +
             `(${postsLabel(days[0].posts.length)}), contre ${fmtX(last.typ)} le ${JOURS_LONGS[last.key]}.`);
  }
  const slots = slotGroups(data).filter(g => g.posts.length >= MIN_GROUP_POSTS)
    .map(g => ({ ...g, typ: typicalRatio(g.posts) })).sort((a, b) => b.typ - a.typ);
  out.push(slots.length >= 2
    ? `Meilleur moment de la journée : ${strong(slots[0].full.replace(/^./, c => c.toLowerCase()))}, à ${strong(fmtX(slots[0].typ))} un post typique de l'année (${postsLabel(slots[0].posts.length)}).`
    : `Pas encore assez de posts avec l'heure renseignée pour désigner un meilleur moment de la journée (il en faut au moins ${MIN_GROUP_POSTS} par créneau).`);
  return out;
}

function takeawaysHistorique(data) {
  const years = [...new Set(data.map(d => d.date.getFullYear()))].sort((a, b) => a - b);
  if (years.length < 2) {
    return data.length ? ["Une seule année dans la période : l'historique se lit mieux avec plusieurs années de publications."] : [];
  }
  const L = years[years.length - 1], P = years[years.length - 2];
  const inL = data.filter(d => d.date.getFullYear() === L);
  const inP = data.filter(d => d.date.getFullYear() === P);
  const out = [];

  /* Année en cours : on compare à la même date de l'année précédente */
  const now = new Date();
  if (L === now.getFullYear()) {
    const cut = new Date(P, now.getMonth(), now.getDate(), 23, 59, 59);
    out.push(`En ${L}, tu as publié ${strong(postsLabel(inL.length))} à ce jour, contre ${postsLabel(inP.filter(d => d.date <= cut).length)} à la même date en ${P}.`);
  } else {
    out.push(`En ${L}, tu as publié ${strong(postsLabel(inL.length))}, contre ${postsLabel(inP.length)} en ${P}.`);
  }
  const tL = typicalImp(inL), tP = typicalImp(inP);
  if (tP > 0) {
    out.push(`Un post typique de ${L} est affiché ${strong(fmt(tL))} fois, contre ${fmt(tP)} en ${P} (${strong(fmtSignedPct((tL - tP) / tP * 100))}).`);
  }
  out.push(`Engagement hors clics d'un post typique : ${strong(fmtPct(median(inL.map(d => d.tauxEngagementHorsClics))))} en ${L}, ` +
           `contre ${fmtPct(median(inP.map(d => d.tauxEngagementHorsClics)))} en ${P}.`);
  if (Math.min(inL.length, inP.length) < MIN_GROUP_POSTS) {
    out.push(`Attention : l'une de ces années compte moins de ${MIN_GROUP_POSTS} posts, ces écarts sont peu fiables.`);
  }
  return out;
}

/* ── Infobulles ⓘ : au clic et au toucher ──
   Le survol n'existe pas sur mobile : un clic (ou un toucher) ouvre
   l'infobulle, un clic ailleurs ou Échap la referme. Au clavier, le focus
   l'ouvre déjà (CSS :focus-visible). Délégation sur le document : couvre
   aussi les infobulles créées après coup (tableau du thème). */
function closeInfoPopovers(except) {
  document.querySelectorAll('.chart-info-wrapper.is-open').forEach(w => {
    if (w === except) return;
    w.classList.remove('is-open');
    w.querySelector('.chart-info-btn').setAttribute('aria-expanded', 'false');
  });
}

function initInfoPopovers() {
  document.addEventListener('click', (e) => {
    if (e.target.closest('.chart-info-popover')) return;           // lecture de l'infobulle ouverte
    const btn = e.target.closest('.chart-info-btn');
    const wrapper = btn ? btn.parentElement : null;
    closeInfoPopovers(wrapper);
    if (wrapper) btn.setAttribute('aria-expanded', String(wrapper.classList.toggle('is-open')));
  });
  /* Échap ferme aussi une infobulle ouverte au clavier (focus) ou au survol,
     sans déplacer le focus (WCAG 1.4.13) : elle reste écartée jusqu'à ce que
     le focus ou la souris quitte le bouton. */
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    closeInfoPopovers(null);
    const active = document.activeElement && document.activeElement.closest('.chart-info-wrapper');
    [active, ...document.querySelectorAll('.chart-info-wrapper:hover')].forEach(w => w && w.classList.add('is-dismissed'));
  });
  const undismiss = (e) => {
    const w = e.target.closest && e.target.closest('.chart-info-wrapper');
    if (w && !w.contains(e.relatedTarget)) w.classList.remove('is-dismissed');
  };
  document.addEventListener('focusout', undismiss);
  document.addEventListener('mouseout', undismiss);
}

/* ── Glossaire ── (<dialog> natif : Échap, fond inerte et retour du focus) */
function initGlossary() {
  const dlg = $('glossary');
  $('glossary-btn').addEventListener('click', () => { closeInfoPopovers(null); dlg.showModal(); });
  $('glossary-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });   // clic sur le fond
  $('tour-replay').addEventListener('click', () => { dlg.close(); startTour(); });
}

/* ── Visite guidée ── 4 étapes au premier chargement, relançable depuis le glossaire */
const TOUR_KEY = 'linkedin-analytics-tour-done';
const TOUR_STEPS = [
  { target: () => document.querySelector('.tab-bar'),
    title: 'Chaque onglet répond à une question',
    text: "Commence par la Vue d'ensemble, puis ouvre l'onglet qui répond à ta question : « Quels posts ont marché ? », « Quand et à quel rythme publier ? »…" },
  { target: () => document.querySelector('.view-toggle'),
    title: 'Vue essentielle ou vue complète',
    text: "La vue essentielle montre l'indispensable de chaque onglet. La vue complète ajoute les analyses détaillées : nuages de points, radars, distributions." },
  { target: () => [...document.querySelectorAll('.tab-panel.is-active .chart-info-btn')].find(b => b.offsetParent),
    title: "Chaque graphique s'explique",
    text: 'Le bouton ⓘ indique ce que montre le graphique, comment le lire et à quoi faire attention.' },
  { target: () => $('glossary-btn'),
    title: "Un mot t'échappe ?",
    text: "Le glossaire définit tous les termes : post typique, indice de visibilité, taux d'engagement… Tu peux aussi y relancer cette visite." },
];
let tourStep = -1;

function maybeStartTour() {
  let done = false;
  try { done = localStorage.getItem(TOUR_KEY) === '1'; } catch (e) { /* stockage indisponible */ }
  if (!done) startTour();
}

function startTour() {
  closeInfoPopovers(null);
  showTourStep(0);
}

function showTourStep(i) {
  document.querySelectorAll('.tour-target').forEach(el => el.classList.remove('tour-target'));
  if (i >= TOUR_STEPS.length) { endTour(); return; }
  tourStep = i;
  const step = TOUR_STEPS[i];
  const target = step.target();
  $('tour-step').textContent  = `${i + 1} / ${TOUR_STEPS.length}`;
  $('tour-title').textContent = step.title;
  $('tour-text').textContent  = step.text;
  $('tour-next').textContent  = i === TOUR_STEPS.length - 1 ? 'Terminer' : 'Suivant';
  $('tour').hidden = false;
  if (target) {
    target.classList.add('tour-target');
    target.scrollIntoView({ block: 'center' });
  }
  positionTour();
  $('tour-next').focus();
}

/* Carte placée sous l'élément visé (au-dessus s'il manque de place) ;
   sur mobile, fixée en bas de l'écran comme une bottom sheet. */
function positionTour() {
  const tour = $('tour');
  if (!tour || tour.hidden) return;
  const sheet = window.innerWidth <= 768;
  tour.classList.toggle('tour--sheet', sheet);
  if (sheet) { tour.style.top = tour.style.left = ''; return; }
  const target = document.querySelector('.tour-target');
  const t = tour.getBoundingClientRect();
  const margin = 16, gap = 12;
  if (!target) {
    tour.style.top  = `${(innerHeight - t.height) / 2}px`;
    tour.style.left = `${(innerWidth - t.width) / 2}px`;
    return;
  }
  const r = target.getBoundingClientRect();
  let top = r.bottom + gap;
  if (top + t.height > innerHeight - margin) top = Math.max(margin, r.top - gap - t.height);
  const left = Math.min(Math.max(margin, r.left), innerWidth - t.width - margin);
  tour.style.top  = `${top}px`;
  tour.style.left = `${left}px`;
}

function endTour() {
  document.querySelectorAll('.tour-target').forEach(el => el.classList.remove('tour-target'));
  $('tour').hidden = true;
  tourStep = -1;
  try { localStorage.setItem(TOUR_KEY, '1'); } catch (e) { /* stockage indisponible */ }
}

function initTour() {
  $('tour-next').addEventListener('click', () => showTourStep(tourStep + 1));
  $('tour-skip').addEventListener('click', endTour);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('tour').hidden) endTour(); });
  window.addEventListener('resize', positionTour);
  window.addEventListener('scroll', positionTour, { passive: true });
}

/* ─── Utilities ──────────────────────────────────────────────── */

function fmt(n)     { return Math.round(n).toLocaleString('fr-FR'); }
/* Nombre décimal au format français : 2,3 et non 2.3 */
function fmtDec(n, digits = 1) { return (+n).toFixed(digits).replace('.', ','); }
/* Pourcentage signé : +4,9 % / −1,2 % */
function fmtSignedPct(n) { return (n >= 0 ? '+' : '−') + fmtDec(Math.abs(n)) + '\u202f%'; }
/* « 1 post », « 12 posts » */
function postsLabel(n) { return `${fmt(n)} post${n > 1 ? 's' : ''}`; }
function fmtK(n)    {
  if (Math.abs(n) >= 1_000_000) return `${fmtDec(n / 1_000_000)}\u202fM`;
  if (Math.abs(n) >= 1_000)     return `${fmtDec(n / 1_000)}\u202fk`;
  return Number.isInteger(n) ? String(n) : fmtDec(n);
}
function fmtPct(n)  { return `${(+n).toFixed(2).replace('.', ',')} %`; }

function formatDisplayDate(date) {
  return date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function truncate(str, maxLen) {
  if (!str) return '';
  return str.length > maxLen ? str.slice(0, maxLen) + '…' : str;
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function debounce(fn, delay) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); };
}

function hexToRgba(hex, alpha) {
  const h = hex.replace('#', '');
  const full = h.length === 3
    ? h.split('').map(c => c + c).join('')
    : h;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}
