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
      if (target.endsWith(".json") && fs.existsSync(target)) {
        return JSON.parse(fs.readFileSync(target, "utf8"));
      }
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
  console.log("1. Checking all App Router pages, sidebar routes, and components...");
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
    "app/reports/page.tsx",
    "app/report/[id]/page.tsx",
    "app/owner/page.tsx",
    "app/ledger/page.tsx",
    "app/traces/page.tsx",
    "app/limits/page.tsx",
    "app/security-tests/page.tsx",
    "app/pause/page.tsx",
    "components/AppShell.tsx",
    "components/LedgerFeed.tsx",
    "components/ScanPaymentStep.tsx",
    "components/WalletLimitsPanel.tsx",
    "components/EmergencyPausePanel.tsx",
    "components/ThemeToggle.tsx",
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
    "next.config.js",
    "lib/types.ts",
    "lib/format.ts",
    "lib/deployments.ts",
    "lib/network.ts",
    "lib/useWalletNetwork.ts",
    "lib/walletErrors.ts",
    "lib/sampleData.ts",
    "lib/mockData.ts",
    "lib/api.ts",
    "lib/wagmi.ts"
  ];

  for (const file of requiredFiles) {
    const fullPath = path.resolve(__dirname, "..", file);
    assert(fs.existsSync(fullPath), `Missing required dashboard file: ${file}`);
  }

  console.log("2. Checking full-width layout, ledger identity, and sidebar structure...");
  const layoutSrc = fs.readFileSync(path.resolve(__dirname, "../app/layout.tsx"), "utf8");
  assert(!layoutSrc.includes("max-w-[1200px]"), "Root layout must not constrain pages to a narrow centered column");

  const shellSrc = fs.readFileSync(path.resolve(__dirname, "../components/AppShell.tsx"), "utf8");
  assert(shellSrc.includes("240") && shellSrc.includes("64"), "AppShell must define 240px expanded and 64px collapsed widths");
  assert(shellSrc.includes("aria-expanded={!isCollapsed}"), "Sidebar toggle must include aria-expanded");
  assert(shellSrc.includes('e.key.toLowerCase() === "b"'), "AppShell must support Ctrl+B shortcut");
  assert(!shellSrc.includes("localStorage"), "Sidebar collapse state must stay in session memory, not localStorage");
  for (const route of ["/scan", "/jobs", "/reports", "/owner", "/ledger", "/traces", "/limits", "/security-tests", "/pause"]) {
    assert(shellSrc.includes(`"${route}"`), `Sidebar missing route ${route}`);
  }

  const globalsCss = fs.readFileSync(path.resolve(__dirname, "../app/globals.css"), "utf8");
  assert(globalsCss.includes("#0A0A0B"), "Missing dark background #0A0A0B");
  assert(globalsCss.includes("prefers-color-scheme: light"), "Missing light mode media query");
  assert(globalsCss.includes('html[data-theme="light"]'), "Missing explicit light mode data-theme override");
  assert(globalsCss.includes("--status-success") && globalsCss.includes("--status-warning") && globalsCss.includes("--status-danger"), "Missing semantic status color tokens for light/dark inversion");
  assert(globalsCss.includes("#6366F1"), "Missing indigo #6366F1 accent");

  const srcFiles = [
    ...collectFiles(path.resolve(__dirname, "../app")),
    ...collectFiles(path.resolve(__dirname, "../components")),
    ...collectFiles(path.resolve(__dirname, "../lib"))
  ];
  for (const f of srcFiles) {
    const content = fs.readFileSync(f, "utf8");
    assert(!content.toLowerCase().includes("#2dd4bf"), `Found leftover teal color in ${f}`);
    assert(!content.includes("text-emerald-400") && !content.includes("text-amber-400") && !content.includes("text-red-400"), `Found non-inverted -400 status color in ${f}`);
  }
  assert(shellSrc.includes("<ThemeToggle"), "AppShell must render ThemeToggle");

  const landingSrc = fs.readFileSync(path.resolve(__dirname, "../app/page.tsx"), "utf8");
  assert(
    landingSrc.includes("Smart contract triage by an agent that keeps its own books."),
    "Landing page missing updated hero headline"
  );
  assert(landingSrc.includes('triggerLaunch(e.currentTarget, "/scan")'), "Landing page missing Let's go -> /scan transition");
  assert(landingSrc.includes('href="/report/sample"'), "Landing page missing link to sample report");

  const ledgerSrc = fs.readFileSync(path.resolve(__dirname, "../components/LedgerFeed.tsx"), "utf8");
  assert(ledgerSrc.includes("Simulated activity"), "LedgerFeed must label simulated activity clearly");
  assert(ledgerSrc.includes("h-[352px]") && ledgerSrc.includes("h-[44px]"), "LedgerFeed must lock 8x44px fixed height");
  assert(ledgerSrc.includes("IntersectionObserver") && ledgerSrc.includes("visibilitychange"), "LedgerFeed must pause off-screen/hidden");
  assert(!landingSrc.includes("hero-dot-grid") && !globalsCss.includes("hero-dot-grid"), "Hero dot-grid must be removed");
  assert(!landingSrc.includes("border-l border-border/40"), "Vertical column hairlines must be removed");

  const scanSrc = fs.readFileSync(path.resolve(__dirname, "../app/scan/page.tsx"), "utf8");
  assert(scanSrc.includes('dynamic('), "/scan must lazy-load heavy editor/wallet components");

  const launchCtxSrc = fs.readFileSync(path.resolve(__dirname, "../components/LaunchContext.tsx"), "utf8");
  assert(launchCtxSrc.includes("router.prefetch"), "LaunchProvider must prefetch /scan and sidebar routes");
  assert(!launchCtxSrc.includes("localStorage"), "Onboarding dismissal must stay in session memory, not localStorage");

  const apiSrc = fs.readFileSync(path.resolve(__dirname, "../lib/api.ts"), "utf8");
  assert(apiSrc.includes("NEXT_PUBLIC_API_URL"), "lib/api.ts must read NEXT_PUBLIC_API_URL");
  assert(
    fs.existsSync(path.resolve(__dirname, "../.env.example")),
    "Missing dashboard/.env.example"
  );

  // Verify shared/deployments/base-sepolia.json loading & absence of private keys in dashboard
  const nextCfg = require("../next.config.js");
  assert(
    nextCfg?.env?.NEXT_PUBLIC_BASE_SEPOLIA_DEPLOYMENT,
    "next.config.js must inject NEXT_PUBLIC_BASE_SEPOLIA_DEPLOYMENT from shared/deployments/base-sepolia.json"
  );
  process.env.NEXT_PUBLIC_BASE_SEPOLIA_DEPLOYMENT = nextCfg.env.NEXT_PUBLIC_BASE_SEPOLIA_DEPLOYMENT;
  const deployments = loadTsModule("lib/deployments.ts");
  assert.strictEqual(deployments.BASE_SEPOLIA_DEPLOYMENT.chainId, 84532);
  assert.strictEqual(deployments.BASE_SEPOLIA_DEPLOYMENT.rpcUrl, "https://sepolia.base.org");
  assert.strictEqual(
    deployments.BASE_SEPOLIA_DEPLOYMENT.usdcAddress,
    "0x03b714eC1D140AfaED2aE0b013277291df9B2Ce2"
  );
  assert.strictEqual(
    deployments.BASE_SEPOLIA_DEPLOYMENT.agentWalletAddress,
    "0xb2d34137895e85A379FD1d3B155619D6a6cb790B"
  );
  assert.strictEqual(
    deployments.BASE_SEPOLIA_DEPLOYMENT.escrowAddress,
    "0x931FFaBbf61Eb28040C5C06EE12035dCF32FE710"
  );
  assert.strictEqual(
    deployments.BASE_SEPOLIA_DEPLOYMENT.reputationRegistryAddress,
    "0x38F99d21A1B285244deF78734a64e8E9ad7602CA"
  );
  assert.strictEqual(
    deployments.BASE_SEPOLIA_DEPLOYMENT.ownerAddress,
    "0x2b87aE6152cdCbcf6a7ee1C3884c91440c96bf7b"
  );
  assert.strictEqual(
    deployments.BASE_SEPOLIA_DEPLOYMENT.sessionKeyAddress,
    "0x416c07Dc6Cb2EcCe016B29664D129Ea5117EAa3C"
  );
  assert.strictEqual(deployments.BASE_SEPOLIA_DEPLOYMENT.deployBlock, "0x4929b68");
  assert(deployments.getExplorerTxUrl("0xabc").startsWith("https://sepolia.basescan.org/tx/"));

  const sharedManifestRaw = fs.readFileSync(
    path.resolve(__dirname, "../../shared/deployments/base-sepolia.json"),
    "utf8"
  );
  assert(!sharedManifestRaw.toLowerCase().includes("private"), "shared/deployments/base-sepolia.json must not contain private keys");

  const walletErrors = loadTsModule("lib/walletErrors.ts");
  assert.strictEqual(walletErrors.formatWalletError("User rejected the request").kind, "rejected");
  assert.strictEqual(walletErrors.formatWalletError("ERC20InsufficientBalance: transfer amount exceeds balance").kind, "insufficient_funds");
  assert.strictEqual(walletErrors.formatWalletError("Chain mismatch detected").kind, "wrong_network");

  for (const f of srcFiles) {
    const content = fs.readFileSync(f, "utf8");
    assert(!content.includes("PRIVATE_KEY") && !content.includes("SESSION_KEY") && !content.includes("MNEMONIC"), `Private key reference forbidden in dashboard: ${f}`);
  }

  const payStepSrc = fs.readFileSync(path.resolve(__dirname, "../components/ScanPaymentStep.tsx"), "utf8");
  assert(payStepSrc.includes("Get test USDC") && payStepSrc.includes('functionName: "mint"'), "ScanPaymentStep must support MockUSDC mint");
  assert(payStepSrc.includes('functionName: "transfer"') && payStepSrc.includes("waitForTransactionReceipt"), "ScanPaymentStep must execute and wait for ERC20 transfer receipt");
  assert(payStepSrc.includes("Basescan"), "ScanPaymentStep must include Basescan tx link");
  assert(payStepSrc.includes("useWalletNetwork") && !payStepSrc.includes("useChainId"), "ScanPaymentStep must read real wallet chain via useWalletNetwork instead of useChainId");
  assert(payStepSrc.includes("disabled={busy || wrongNetwork}"), "ScanPaymentStep must disable Get test USDC and Pay while on wrong network");
  assert(payStepSrc.includes("Switch to Base Sepolia"), "ScanPaymentStep must show a Switch to Base Sepolia button when on wrong network");

  const pausePanelSrc = fs.readFileSync(path.resolve(__dirname, "../components/EmergencyPausePanel.tsx"), "utf8");
  assert(pausePanelSrc.includes('functionName: "owner"') && pausePanelSrc.includes("Read-only view"), "EmergencyPausePanel must verify on-chain owner() and show read-only view for non-owners");
  assert(pausePanelSrc.includes('functionName: fn'), "EmergencyPausePanel must sign pause/unpause in browser");
  assert(pausePanelSrc.includes("useWalletNetwork") && !pausePanelSrc.includes("useChainId"), "EmergencyPausePanel must read real wallet chain via useWalletNetwork");
  assert(shellSrc.includes("useWalletNetwork") && !shellSrc.includes("useChainId"), "AppShell must read real wallet chain via useWalletNetwork");

  // Network detection, chain switching, and wallet_addEthereumChain fallback tests
  const network = loadTsModule("lib/network.ts");
  assert.strictEqual(network.parseChainId("0x1"), 1);
  assert.strictEqual(network.parseChainId("0x14a34"), 84532);
  assert.strictEqual(network.formatChainLabel(1), "Ethereum Mainnet (1)");
  assert.strictEqual(network.formatChainLabel(84532), "Base Sepolia (84532)");
  assert.strictEqual(network.isWrongNetwork(true, 1, 84532), true);
  assert.strictEqual(network.isWrongNetwork(true, 84532, 84532), false);

  // Case A: on chain 1 -> switchChain succeeds without wallet_addEthereumChain
  let liveChain = 1;
  let addChainCalled = 0;
  await network.switchOrAddTargetChain({
    currentChainId: liveChain,
    targetChainId: 84532,
    readChainId: async () => liveChain,
    switchChain: async ({ chainId }) => {
      liveChain = chainId;
    },
    getProvider: async () => ({
      request: async ({ method }) => {
        if (method === "wallet_addEthereumChain") addChainCalled += 1;
      }
    })
  });
  assert.strictEqual(liveChain, 84532);
  assert.strictEqual(addChainCalled, 0);

  // Case B: on chain 1 -> 84532 unknown (4902) -> calls wallet_addEthereumChain with Base Sepolia params
  let liveChainUnknown = 1;
  let addedParams = null;
  await network.switchOrAddTargetChain({
    currentChainId: liveChainUnknown,
    targetChainId: 84532,
    readChainId: async () => liveChainUnknown,
    switchChain: async ({ chainId }) => {
      if (!addedParams) {
        const err = new Error("Unrecognized chain ID");
        err.code = 4902;
        throw err;
      }
      liveChainUnknown = chainId;
    },
    getProvider: async () => ({
      request: async ({ method, params }) => {
        if (method === "wallet_addEthereumChain") {
          addedParams = params[0];
          liveChainUnknown = 84532;
        }
      }
    })
  });
  assert.strictEqual(liveChainUnknown, 84532);
  assert.strictEqual(addedParams.chainId, "0x14a34");
  assert.strictEqual(addedParams.rpcUrls[0], "https://sepolia.base.org");
  assert.strictEqual(addedParams.blockExplorerUrls[0], "https://sepolia.basescan.org");
  assert.strictEqual(addedParams.nativeCurrency.symbol, "ETH");

  // Case C: wallet stays on chain 1 after switchChain -> throws clear wrong-network error
  let refused = false;
  try {
    await network.switchOrAddTargetChain({
      currentChainId: 1,
      targetChainId: 84532,
      readChainId: async () => 1,
      switchChain: async () => {}
    });
  } catch (err) {
    refused = err.message.includes("Ethereum Mainnet (1)");
  }
  assert.strictEqual(refused, true, "Must reject if wallet stays on chain 1 after switch attempt");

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

    const reportRes = await api.fetchReport(jobRes.data.job_id);
    assert.strictEqual(reportRes.data.target_contract, "VaultCheck");

    const traceRes = await api.fetchJobTrace(jobRes.data.job_id);
    assert(traceRes.data.length >= 4);

    const pnlRes = await api.fetchAgentPnL();
    assert(pnlRes.data.total_jobs >= 3);

    const paused = await api.pauseAgent("owner-test");
    assert.strictEqual(paused.data.is_paused, true);
    const unpaused = await api.unpauseAgent("owner-test");
    assert.strictEqual(unpaused.data.is_paused, false);
  } finally {
    global.fetch = origFetch;
  }

  console.log("5. Checking self-contained Vercel deployment bundle & Offline state...");
  assert(
    fs.existsSync(path.resolve(__dirname, "../lib/base-sepolia.json")),
    "Missing synced dashboard/lib/base-sepolia.json"
  );
  assert(
    fs.existsSync(path.resolve(__dirname, "../scripts/sync-deployments.js")),
    "Missing dashboard/scripts/sync-deployments.js"
  );
  const bundledManifest = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "../lib/base-sepolia.json"), "utf8")
  );
  assert.strictEqual(bundledManifest.chainId, 84532);
  assert.strictEqual(bundledManifest.contracts.MockUSDC, "0x03b714eC1D140AfaED2aE0b013277291df9B2Ce2");
  assert(!JSON.stringify(bundledManifest).toLowerCase().includes("privatekey"));

  const origEnv = process.env.ENV;
  const origInjected = process.env.NEXT_PUBLIC_BASE_SEPOLIA_DEPLOYMENT;
  try {
    process.env.ENV = "production";
    delete process.env.NEXT_PUBLIC_BASE_SEPOLIA_DEPLOYMENT;
    const deploymentsMod = loadTsModule("lib/deployments.ts");
    assert.strictEqual(deploymentsMod.BASE_SEPOLIA_DEPLOYMENT.chainId, 84532);
    assert.strictEqual(
      deploymentsMod.BASE_SEPOLIA_DEPLOYMENT.agentWalletAddress,
      "0xb2d34137895e85A379FD1d3B155619D6a6cb790B"
    );
  } finally {
    if (origEnv === undefined) delete process.env.ENV;
    else process.env.ENV = origEnv;
    if (origInjected !== undefined) process.env.NEXT_PUBLIC_BASE_SEPOLIA_DEPLOYMENT = origInjected;
  }

  assert(shellSrc.includes("Agent API offline:"), "AppShell must show clear Offline banner when API is unreachable");

  console.log("All dashboard shell & route tests PASSED.");
  process.exit(0);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
