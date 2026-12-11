const fs = require("fs");
const path = require("path");
const assert = require("assert");
const ts = require("typescript");

function loadTsModule(relPath, cache = {}) {
  const fullPath = path.resolve(__dirname, "..", relPath);
  if (cache[fullPath]) return cache[fullPath].exports;

  const source = fs.readFileSync(fullPath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true
    }
  });

  const mod = { exports: {} };
  cache[fullPath] = mod;

  const localRequire = (spec) => {
    if (spec.startsWith("./") || spec.startsWith("../")) {
      const target = path.resolve(path.dirname(fullPath), spec);
      const tsFile = target.endsWith(".ts") ? target : `${target}.ts`;
      if (fs.existsSync(tsFile)) {
        return loadTsModule(path.relative(path.resolve(__dirname, ".."), tsFile), cache);
      }
    }
    return require(spec);
  };

  const fn = new Function("exports", "require", "module", "__filename", "__dirname", transpiled.outputText);
  fn(mod.exports, localRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

function collectFiles(dir) {
  let out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out = out.concat(collectFiles(p));
    else out.push(p);
  }
  return out;
}

async function runTests() {
  console.log("1. Checking required routes, components, and libraries...");
  const requiredFiles = [
    "package.json",
    "tsconfig.json",
    "tailwind.config.js",
    "app/globals.css",
    "app/layout.tsx",
    "app/providers.tsx",
    "app/page.tsx",
    "app/scan/page.tsx",
    "app/jobs/page.tsx",
    "app/jobs/[id]/page.tsx",
    "app/report/[id]/page.tsx",
    "app/owner/page.tsx",
    "components/Header.tsx",
    "components/Footer.tsx",
    "components/LaunchContext.tsx",
    "components/ArchitectureDiagram.tsx",
    "components/CodeEditor.tsx",
    "components/CountUp.tsx",
    "components/ReportView.tsx",
    "components/QuoteCard.tsx",
    "components/CopyButton.tsx",
    "components/SeverityBadge.tsx",
    "components/Skeleton.tsx",
    "components/FindingRow.tsx",
    "components/TraceDrawer.tsx",
    "components/ConfirmDialog.tsx",
    "lib/types.ts",
    "lib/format.ts",
    "lib/sampleData.ts",
    "lib/mockData.ts",
    "lib/api.ts",
    "lib/wagmi.ts"
  ];

  for (const file of requiredFiles) {
    const fullPath = path.resolve(__dirname, "..", file);
    assert(fs.existsSync(fullPath), `Missing required dashboard file: ${file}`);
  }

  console.log("2. Checking design tokens, landing content, and /scan transition...");
  const globalsCss = fs.readFileSync(path.resolve(__dirname, "../app/globals.css"), "utf8");
  assert(globalsCss.includes("#0A0A0B"), "Missing dark background #0A0A0B");
  assert(globalsCss.includes("prefers-color-scheme: light"), "Missing light mode media query");
  assert(globalsCss.includes("#6366F1"), "Missing indigo #6366F1 accent");

  // Confirm old teal accent was removed across source folders
  const srcFiles = [
    ...collectFiles(path.resolve(__dirname, "../app")),
    ...collectFiles(path.resolve(__dirname, "../components")),
    ...collectFiles(path.resolve(__dirname, "../lib"))
  ];
  for (const f of srcFiles) {
    const content = fs.readFileSync(f, "utf8");
    assert(!content.toLowerCase().includes("#2dd4bf"), `Found leftover teal color in ${f}`);
  }

  const landingSrc = fs.readFileSync(path.resolve(__dirname, "../app/page.tsx"), "utf8");
  assert(
    landingSrc.includes("Security triage for smart contracts, run by an autonomous agent."),
    "Landing page missing hero headline"
  );
  assert(landingSrc.includes('triggerLaunch(e.currentTarget, "/scan")'), "Landing page missing Let's go -> /scan transition");
  assert(landingSrc.includes('href="/report/sample"'), "Landing page missing link to sample report");

  const launchCtxSrc = fs.readFileSync(path.resolve(__dirname, "../components/LaunchContext.tsx"), "utf8");
  assert(!launchCtxSrc.includes("localStorage"), "Onboarding dismissal must stay in session memory, not localStorage");

  const reportViewSrc = fs.readFileSync(path.resolve(__dirname, "../components/ReportView.tsx"), "utf8");
  assert(
    reportViewSrc.includes("Pre-audit triage, not a certified audit."),
    "Report view missing required pre-audit disclaimer"
  );

  console.log("3. Testing formatting helpers & /report/sample...");
  const format = loadTsModule("lib/format.ts");
  assert.strictEqual(
    format.truncateAddress("0x12ab34567890abcdef1234567890abcdef89ef"),
    "0x12ab…89ef"
  );
  assert.strictEqual(format.formatRawUsdc("15000000"), "15.00");

  console.log("4. Testing end-to-end mock fallback flow & sample report...");
  const origFetch = global.fetch;
  global.fetch = async () => {
    throw new Error("ECONNREFUSED simulated offline API");
  };

  try {
    const api = loadTsModule("lib/api.ts");

    const sampleRes = await api.fetchReport("sample");
    assert.strictEqual(sampleRes.data.target_contract, "TreasuryVault");
    assert(sampleRes.data.findings.length >= 1);

    const sampleContract = `pragma solidity ^0.8.20;
contract VaultCheck {
  mapping(address => uint256) balances;
  function withdraw() external {
    (bool ok, ) = msg.sender.call{value: balances[msg.sender]}("");
    require(ok);
  }
}`;

    const quoteRes = await api.requestQuote(sampleContract, "standard");
    assert.strictEqual(quoteRes.isMock, true);
    assert.strictEqual(quoteRes.data.price_usdc, 15);

    const jobRes = await api.submitPaidJob({
      customer_address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      contract_source: sampleContract,
      scan_depth: "standard",
      tx_hash: "0x" + "a".repeat(64)
    });
    assert.strictEqual(jobRes.isMock, true);
    assert(jobRes.data.job_id);

    const reportRes = await api.fetchReport(jobRes.data.job_id);
    assert.strictEqual(reportRes.isMock, true);
    assert.strictEqual(reportRes.data.target_contract, "VaultCheck");

    const traceRes = await api.fetchJobTrace(jobRes.data.job_id);
    assert.strictEqual(traceRes.isMock, true);
    assert(traceRes.data.length >= 4);

    const pnlRes = await api.fetchAgentPnL();
    assert.strictEqual(pnlRes.isMock, true);
    assert(pnlRes.data.total_jobs >= 3);

    const paused = await api.pauseAgent("owner-test");
    assert.strictEqual(paused.data.is_paused, true);
    const unpaused = await api.unpauseAgent("owner-test");
    assert.strictEqual(unpaused.data.is_paused, false);
  } finally {
    global.fetch = origFetch;
  }

  console.log("All dashboard redesign tests PASSED.");
  process.exit(0);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
