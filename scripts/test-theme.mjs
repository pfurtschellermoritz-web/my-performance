import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const repoRoot = process.cwd();
const require = createRequire(path.join(repoRoot, 'package.json'));
const ts = require('typescript');

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.join(repoRoot, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      jsx: ts.JsxEmit.React,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (spec in mocks) return mocks[spec];
    if (spec.startsWith('@/')) {
      const target = spec.slice(2);
      for (const ext of ['.ts', '.tsx', '/index.ts']) {
        const candidate = path.join('src', target + ext);
        if (fs.existsSync(path.join(repoRoot, candidate))) {
          return loadTsModule(candidate, mocks);
        }
      }
    }
    return require(spec);
  };

  const fn = new Function('require', 'module', 'exports', transpiled);
  vm.runInThisContext;
  fn(localRequire, mod, mod.exports);
  return mod.exports;
}

const baseMocks = {
  '@react-native-async-storage/async-storage': {
    default: { getItem: async () => null, setItem: async () => {} },
  },
  react: {
    default: {},
    createContext: () => ({ Provider: () => null }),
    useCallback: (fn) => fn,
    useContext: () => ({}),
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useState: (v) => [v, () => {}],
  },
  'react-native': {
    Appearance: { setColorScheme: () => {} },
    Platform: { OS: 'ios', select: (obj) => obj.ios ?? obj.default },
    StyleSheet: { create: (s) => s },
    useColorScheme: () => 'dark',
  },
};

const themeMod = loadTsModule('src/constants/fitness-theme.ts', baseMocks);

// 1. Dark & Light palettes have identical keys and distinct surfaces
const darkKeys = Object.keys(themeMod.FitnessDarkColors).sort();
const lightKeys = Object.keys(themeMod.FitnessLightColors).sort();
assert.deepEqual(darkKeys, lightKeys, 'Dark and Light palettes must define identical keys');
assert.equal(themeMod.FitnessDarkColors.background, '#000000', 'Dark mode keeps exact OLED black');
assert.notEqual(
  themeMod.FitnessLightColors.background,
  themeMod.FitnessDarkColors.background,
  'Light mode must use a light background'
);
assert.notEqual(
  themeMod.FitnessLightColors.textPrimary,
  themeMod.FitnessDarkColors.textPrimary,
  'Light mode must use high-contrast dark text'
);

// 2. applyActiveFitnessTheme switches live FitnessColors object cleanly
themeMod.applyActiveFitnessTheme('light');
assert.equal(themeMod.FitnessColors.background, themeMod.FitnessLightColors.background);
assert.equal(themeMod.FitnessColors.textPrimary, themeMod.FitnessLightColors.textPrimary);

themeMod.applyActiveFitnessTheme('dark');
assert.equal(themeMod.FitnessColors.background, themeMod.FitnessDarkColors.background);
assert.equal(themeMod.FitnessColors.textPrimary, themeMod.FitnessDarkColors.textPrimary);

// 3. Theme context pure helpers (mocking react/react-native/async-storage)
const themeCtx = loadTsModule('src/context/theme-context.tsx', baseMocks);

assert.equal(
  themeCtx.DEFAULT_THEME_PREFERENCE,
  'dark',
  'Default theme preference must be dark when nothing is stored'
);
assert.equal(themeCtx.isValidThemePreference('system'), true);
assert.equal(themeCtx.isValidThemePreference('light'), true);
assert.equal(themeCtx.isValidThemePreference('dark'), true);
assert.equal(themeCtx.isValidThemePreference('auto'), false);
assert.equal(themeCtx.isValidThemePreference(null), false);

assert.equal(themeCtx.resolveThemeScheme('dark', 'light'), 'dark');
assert.equal(themeCtx.resolveThemeScheme('light', 'dark'), 'light');
assert.equal(themeCtx.resolveThemeScheme('system', 'light'), 'light');
assert.equal(themeCtx.resolveThemeScheme('system', 'dark'), 'dark');
assert.equal(themeCtx.resolveThemeScheme('system', null), 'dark');
assert.equal(themeCtx.resolveThemeScheme('system', undefined), 'dark');

// 4. Structural wiring checks
const rootLayout = fs.readFileSync(path.join(repoRoot, 'src/app/_layout.tsx'), 'utf8');
assert.ok(rootLayout.includes('<AppThemeProvider>'), '_layout.tsx must wrap app in AppThemeProvider');
assert.ok(
  rootLayout.includes("StatusBar style={isDark ? 'light' : 'dark'}"),
  '_layout.tsx must dynamically update StatusBar style'
);
assert.ok(rootLayout.includes('name="settings"'), '_layout.tsx must register settings stack screen');

const appTabs = fs.readFileSync(path.join(repoRoot, 'src/components/app-tabs.tsx'), 'utf8');
assert.ok(appTabs.includes('useAppTheme'), 'app-tabs.tsx must use useAppTheme');
const tabTriggers = appTabs.match(/<NativeTabs\.Trigger\s+name=/g) ?? [];
assert.equal(tabTriggers.length, 5, 'Bottom navigation must keep exactly 5 tabs (no extra settings tab)');

const settingsScreen = fs.readFileSync(path.join(repoRoot, 'src/app/settings.tsx'), 'utf8');
assert.ok(settingsScreen.includes('DARSTELLUNG'), 'Settings screen must contain Darstellung section');
assert.ok(settingsScreen.includes("id: 'system'"), 'Settings screen must offer System option');
assert.ok(settingsScreen.includes("id: 'light'"), 'Settings screen must offer Hell option');
assert.ok(settingsScreen.includes("id: 'dark'"), 'Settings screen must offer Dunkel option');

for (const tabFile of [
  'src/app/(tabs)/index.tsx',
  'src/app/(tabs)/recovery.tsx',
  'src/app/(tabs)/training.tsx',
  'src/app/(tabs)/stats.tsx',
  'src/app/(tabs)/coach.tsx',
]) {
  const content = fs.readFileSync(path.join(repoRoot, tabFile), 'utf8');
  assert.ok(content.includes('<SettingsButton'), `${tabFile} must render SettingsButton in top header`);
}

// 5. Verify no active app .tsx file still freezes FitnessColors in static StyleSheet.create
function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

const staticLeaks = [];
for (const file of walk(path.join(repoRoot, 'src'))) {
  if (file.endsWith(path.join('context', 'theme-context.tsx'))) continue;
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes('StyleSheet.create(') && text.includes('FitnessColors')) {
    staticLeaks.push(path.relative(repoRoot, file));
  }
}
assert.deepEqual(
  staticLeaks,
  [],
  `Found files still freezing FitnessColors in StyleSheet.create: ${staticLeaks.join(', ')}`
);

console.log('ALL THEME TESTS PASSED (5/5 test groups)');
