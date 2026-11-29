/**
 * TDD Suite: Campus Map Standby / Feature Flag Verification
 * Ensures Campus Map is cleanly hidden across Sidebar, Homepage, Finance/IGP Lockers,
 * and App routing while keeping CampusMap.jsx preserved on standby.
 *
 *   node scripts/campus-map-standby-tdd.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

let failed = 0;
const results = [];
const check = (label, ok, detail = '') => {
  if (ok) results.push(`ok   ${label}`);
  else {
    failed += 1;
    results.push(`FAIL ${label}${detail ? `\n     ${detail}` : ''}`);
  }
};

console.log('=== Slice 1: Feature Flag Seam (src/utils/featureFlags.js) ===');
let flagsMod = null;
try {
  flagsMod = await import('../src/utils/featureFlags.js');
} catch {
  flagsMod = null;
}

check(
  'exports FEATURE_FLAGS and isFeatureEnabled with CAMPUS_MAP_ENABLED set to false (standby)',
  Boolean(
    flagsMod &&
      flagsMod.FEATURE_FLAGS &&
      flagsMod.FEATURE_FLAGS.CAMPUS_MAP_ENABLED === false &&
      typeof flagsMod.isFeatureEnabled === 'function' &&
      flagsMod.isFeatureEnabled('CAMPUS_MAP_ENABLED') === false
  ),
  flagsMod ? JSON.stringify(flagsMod.FEATURE_FLAGS) : 'src/utils/featureFlags.js not found'
);

console.log('\n=== Slice 2: UI & Routing Standby Contracts ===');
const sidebarSrc = fs.readFileSync(path.join(ROOT, 'src/components/Sidebar/Sidebar.jsx'), 'utf8');
const homepageSrc = fs.readFileSync(path.join(ROOT, 'src/Homepage/Homepage.jsx'), 'utf8');
const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
const financeDashSrc = fs.readFileSync(
  path.join(ROOT, 'src/components/Finance/FinanceDashboard.jsx'),
  'utf8'
);
const campusMapExists = fs.existsSync(path.join(ROOT, 'src/components/CampusMap/CampusMap.jsx'));

check(
  'Sidebar.jsx gates the /campus-map navigation link behind FEATURE_FLAGS.CAMPUS_MAP_ENABLED',
  sidebarSrc.includes('CAMPUS_MAP_ENABLED') &&
    /CAMPUS_MAP_ENABLED[\s\S]{0,160}\/campus-map/.test(sidebarSrc),
  'Sidebar.jsx still exposes /campus-map unconditionally'
);

check(
  'Homepage.jsx gates the Campus Map quick access button behind FEATURE_FLAGS.CAMPUS_MAP_ENABLED',
  homepageSrc.includes('CAMPUS_MAP_ENABLED') &&
    /CAMPUS_MAP_ENABLED[\s\S]{0,160}\/campus-map/.test(homepageSrc),
  'Homepage.jsx still pushes Campus Map quick action unconditionally'
);

check(
  'App.jsx gates /campus-map route (redirects when disabled) and IgpProjectManager onNavigateToMap behind FEATURE_FLAGS.CAMPUS_MAP_ENABLED',
  appSrc.includes('CAMPUS_MAP_ENABLED') &&
    appSrc.includes('<Navigate to="/" replace />') &&
    /onNavigateToMap=\{FEATURE_FLAGS\.CAMPUS_MAP_ENABLED/.test(appSrc),
  'App.jsx still renders /campus-map route or passes onNavigateToMap unconditionally'
);

check(
  'FinanceDashboard.jsx hides Locate on Campus Map action on IgpProjectManager when CAMPUS_MAP_ENABLED is false',
  financeDashSrc.includes('CAMPUS_MAP_ENABLED') &&
    /onNavigateToMap=\{FEATURE_FLAGS\.CAMPUS_MAP_ENABLED/.test(financeDashSrc),
  'FinanceDashboard.jsx still passes onNavigateToMap unconditionally'
);

check(
  'CampusMap.jsx source remains preserved on standby so it can be re-enabled cleanly later',
  campusMapExists,
  'src/components/CampusMap/CampusMap.jsx missing'
);

console.log('\n' + results.join('\n'));
console.log(
  failed === 0
    ? '\nAll Campus Map Standby checks PASSED.'
    : `\n${failed} CHECK(S) FAILED`
);
process.exit(failed === 0 ? 0 : 1);
