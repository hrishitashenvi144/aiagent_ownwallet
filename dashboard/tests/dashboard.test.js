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

async function runTests() {
  console.log("1. Checking required Next.js pages, components, and libraries...");
  const requiredFiles = [
    "package.json",
    "tsconfig.json",
    "tailwind.config.js",
    "app/globals.css",
    "app/layout.tsx",
    "app/providers.tsx",
    "app/page.tsx",
    "app/jobs/page.tsx",
    "app/jobs/[id]/page.tsx",
    "app/owner/page.tsx",
    "components/Header.tsx",
    "components/QuoteCard.tsx",
    "components/CopyButton.tsx",
    "components/SeverityBadge.tsx",
    "components/Skeleton.tsx",
    "components/FindingRow.tsx",
    "components/TraceDrawer.tsx",
    "components/ConfirmDialog.tsx",
    "lib/types.ts",
    "lib/format.ts",
    "lib/mockData.ts",
    "lib/api.ts",
    "lib/wagmi.ts"
  ];

  for (const file of requiredFiles) {
    const fullPath = path.resolve(__dirname, "..", file);
    assert(fs.existsSync(fullPath), `Missing required dashboard file: ${file}`);
  }

  console.log("2. Checking design system & copy requirements...");
  const globalsCss = fs.readFileSync(path.resolve(__dirname, "../app/globals.css"), "utf8");
  assert(globalsCss.includes("prefers-color-scheme: dark"), "Missing prefers-color-scheme dark mode");
  assert(globalsCss.includes("#2dd4bf"), "Missing #2dd4bf teal accent token");

  const reportPage = fs.readFileSync(path.resolve(__dirname, "../app/jobs/[id]/page.tsx"), "utf8");
  assert(
    reportPage.includes("Pre-audit triage, not a certified audit."),
    "Report page missing required pre-audit disclaimer"
  );

  console.log("3. Testing formatting helpers...");
  const format = loadTsModule("lib/format.ts");
  assert.strictEqual(
    format.truncateAddress("0x12ab34567890abcdef1234567890abcdef89ef"),
    "0x12ab…89ef"
  );
  assert.strictEqual(format.formatRawUsdc("15000000"), "15.00");
  assert.strictEqual(format.formatUsd(24.5, 2), "$24.50");

  console.log("4. Testing end-to-end mock fallback flow (quote -> 402 -> submit -> report -> trace -> pnl -> pause)...");
  const origFetch = global.fetch;
  global.fetch = async () => {
    throw new Error("ECONNREFUSED simulated offline API");
  };

  try {
    const api = loadTsModule("lib/api.ts");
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
    assert.strictEqual(quoteRes.data.scan_depth, "standard");

    const x402Res = await api.initiateX402Payment({
      customer_address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      contract_source: sampleContract,
      scan_depth: "standard"
    });
    assert.strictEqual(x402Res.isMock, true);
    assert.strictEqual(x402Res.data.required_amount_usdc, 15);

    const jobRes = await api.submitPaidJob({
      customer_address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      contract_source: sampleContract,
      scan_depth: "standard",
      tx_hash: "0x" + "a".repeat(64)
    });
    assert.strictEqual(jobRes.isMock, true);
    assert(jobRes.data.job_id);

    const polledJob = await api.fetchJob(jobRes.data.job_id);
    assert.strictEqual(polledJob.data.job_id, jobRes.data.job_id);

    const reportRes = await api.fetchReport(jobRes.data.job_id);
    assert.strictEqual(reportRes.isMock, true);
    assert.strictEqual(reportRes.data.target_contract, "VaultCheck");
    assert(reportRes.data.findings.length >= 1);
    assert.strictEqual(reportRes.data.findings[0].verified, true);

    const traceRes = await api.fetchJobTrace(jobRes.data.job_id);
    assert.strictEqual(traceRes.isMock, true);
    assert(traceRes.data.length >= 4);

    const pnlRes = await api.fetchAgentPnL();
    assert.strictEqual(pnlRes.isMock, true);
    assert(pnlRes.data.total_jobs >= 3);
    assert(pnlRes.data.total_revenue_usdc >= 60);

    const paused = await api.pauseAgent("owner-test");
    assert.strictEqual(paused.data.is_paused, true);
    const pausedStatus = await api.fetchAgentStatus();
    assert.strictEqual(pausedStatus.data.is_paused, true);

    const unpaused = await api.unpauseAgent("owner-test");
    assert.strictEqual(unpaused.data.is_paused, false);
    const activeStatus = await api.fetchAgentStatus();
    assert.strictEqual(activeStatus.data.is_paused, false);
  } finally {
    global.fetch = origFetch;
  }

  console.log("All dashboard tests PASSED.");
  process.exit(0);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
