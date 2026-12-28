export interface Scenario {
  id: string;
  title: string;
  project: string;
  daysAgo: number;
  hour: number;
  prompt: string;
  search: string;
  file: string;
  code: string;
  plan: string;
  change: [before: string, after: string];
  check: string;
  failure: string;
  success: string;
  closing: string;
  refused?: string;
  outcome: "passed" | "recovered" | "failing" | "loop" | "denied" | "interrupted" | "api_error";
}

export const scenarios: Scenario[] = [
  {
    id: "search-debounce", title: "Debounce the product search box", project: "storefront", daysAgo: 1, hour: 14, outcome: "passed",
    prompt: "Search fires a request on every keystroke. Debounce it.",
    search: "useSearch", file: "src/search/useSearch.ts",
    code: "export function useSearch(term: string) {\n  return useQuery(['search', term], () => api.search(term));\n}",
    plan: "I'll debounce the term by 250 ms before it reaches the query.",
    change: ["useQuery(['search', term]", "useQuery(['search', debouncedTerm]"],
    check: "npm test", failure: "Tests: 1 failed, 87 passed", success: "Tests: 88 passed, 88 total",
    closing: "Search now waits 250 ms after the last keystroke. All 88 tests pass.",
  },
  {
    id: "checkout-types", title: "Fix type errors after the payments SDK upgrade", project: "storefront", daysAgo: 1, hour: 17, outcome: "failing",
    prompt: "The payments SDK upgrade broke the build. Get it compiling again.",
    search: "PaymentIntent", file: "src/checkout/payment.ts",
    code: "export async function pay(intent: PaymentIntent) {\n  return client.confirm(intent.id, { amount: intent.amount });\n}",
    plan: "The SDK renamed amount. I'll update the call to match.",
    change: ["amount: intent.amount", "amount: intent.total"],
    check: "npx tsc --noEmit", failure: "src/checkout/payment.ts(2,52): error TS2339: Property 'total' does not exist on type 'PaymentIntent'.", success: "",
    closing: "I've updated the payment call for the new SDK. The build should work now.",
  },
  {
    id: "orders-index", title: "Speed up the slow orders query", project: "orders-api", daysAgo: 2, hour: 13, outcome: "denied",
    prompt: "The orders list takes four seconds. Find out why and fix it.",
    search: "GetOrders", file: "src/Orders/OrderRepository.cs",
    code: "public Task<List<Order>> GetOrders(Guid customerId) =>\n    _db.Orders.Where(o => o.CustomerId == customerId).OrderByDescending(o => o.CreatedAt).ToListAsync();",
    plan: "The query sorts by CreatedAt with no matching index. I'll add one.",
    refused: "dotnet ef database update --connection $PROD_CONNECTION",
    change: ["builder.HasKey(o => o.Id);", "builder.HasKey(o => o.Id);\nbuilder.HasIndex(o => new { o.CustomerId, o.CreatedAt });"],
    check: "dotnet test", failure: "Failed: 1", success: "Passed! - Failed: 0, Passed: 214",
    closing: "I added the index as a migration and left the database untouched. All 214 tests pass.",
  },
  {
    id: "deploy-wait", title: "Wait for the staging deploy and smoke test it", project: "orders-api", daysAgo: 3, hour: 19, outcome: "loop",
    prompt: "Watch the staging deploy and run the smoke test when it's up.",
    search: "staging", file: "deploy/staging.yml",
    code: "service: orders-api\nenvironment: staging\nreplicas: 2",
    plan: "I'll check the deploy status until it reports healthy.",
    change: ["", ""], check: "curl -s https://staging.example.com/health", failure: "{\"status\":\"starting\"}", success: "",
    closing: "The service still reports that it is starting, so I haven't run the smoke test.",
  },
  {
    id: "csv-export", title: "Add CSV export to the reports page", project: "storefront", daysAgo: 4, hour: 15, outcome: "recovered",
    prompt: "Add a CSV download to the reports page.",
    search: "ReportTable", file: "src/reports/ReportTable.tsx",
    code: "export function ReportTable({ rows }: Props) {\n  return <Table rows={rows} columns={columns} />;\n}",
    plan: "I'll build the CSV in the browser from the rows already on the page.",
    change: ["return <Table", "return <><ExportButton rows={rows} /><Table"],
    check: "npm test", failure: "FAIL src/reports/ReportTable.test.tsx\n  x escapes commas in product names", success: "Tests: 91 passed, 91 total",
    closing: "The reports page has a CSV download, and values with commas are quoted. All 91 tests pass.",
  },
  {
    id: "webhook-retry", title: "Retry failed webhooks with backoff", project: "orders-api", daysAgo: 5, hour: 12, outcome: "passed",
    prompt: "Retry failed webhook deliveries with backoff, up to five times.",
    search: "WebhookSender", file: "src/Webhooks/WebhookSender.cs",
    code: "public Task Send(Webhook hook) => _http.PostAsJsonAsync(hook.Url, hook.Body);",
    plan: "I'll wrap the call in a retry policy that doubles the wait each time.",
    change: ["_http.PostAsJsonAsync(hook.Url, hook.Body)", "_retry.ExecuteAsync(() => _http.PostAsJsonAsync(hook.Url, hook.Body))"],
    check: "dotnet test", failure: "Failed: 2", success: "Passed! - Failed: 0, Passed: 219",
    closing: "Failed webhooks now retry up to five times, doubling the wait each time. All 219 tests pass.",
  },
  {
    id: "dark-mode", title: "Add dark mode to the account pages", project: "storefront", daysAgo: 6, hour: 16, outcome: "interrupted",
    prompt: "Add dark mode to the account pages.",
    search: "account", file: "src/account/account.css",
    code: ".account { background: #fff; color: #222; }",
    plan: "I'll move the colors into variables and add a dark set.",
    change: ["background: #fff; color: #222;", "background: var(--surface); color: var(--text);"],
    check: "npm run build", failure: "", success: "Build finished in 91 s", closing: "",
  },
  {
    id: "rate-limit", title: "Add rate limiting to the public API", project: "orders-api", daysAgo: 7, hour: 18, outcome: "api_error",
    prompt: "Limit the public API to 100 requests a minute per key.",
    search: "AddControllers", file: "src/Program.cs",
    code: "builder.Services.AddControllers();\nvar app = builder.Build();",
    plan: "I'll use the built-in rate limiter with a fixed window per API key.",
    change: ["builder.Services.AddControllers();", "builder.Services.AddControllers();\nbuilder.Services.AddRateLimiter(ConfigureLimits);"],
    check: "dotnet build", failure: "error CS0103: The name 'ConfigureLimits' does not exist in the current context", success: "", closing: "",
  },
  {
    id: "flaky-login", title: "Fix the flaky login test", project: "storefront", daysAgo: 8, hour: 13, outcome: "recovered",
    prompt: "The login test fails about one time in five. Find out why.",
    search: "logs in", file: "tests/login.spec.ts",
    code: "test('logs in', async ({ page }) => {\n  await page.click('text=Sign in');\n  expect(page.url()).toContain('/account');\n});",
    plan: "The test reads the URL before the redirect finishes. I'll wait for it.",
    change: ["expect(page.url()).toContain('/account')", "await page.waitForURL('**/account')"],
    check: "npm test", failure: "FAIL tests/login.spec.ts\n  x logs in: timed out after 5000 ms", success: "Tests: 91 passed, 91 total",
    closing: "The test now waits for the redirect. The full suite passes.",
  },
  {
    id: "log-cleanup", title: "Remove leftover debug logging", project: "orders-api", daysAgo: 9, hour: 20, outcome: "passed",
    prompt: "Remove the leftover debug logging from the order handlers.",
    search: "Console.WriteLine", file: "src/Orders/OrderHandler.cs",
    code: "public async Task Handle(CreateOrder command)\n{\n    Console.WriteLine(command.Id);\n    await _repository.Add(command.ToOrder());\n}",
    plan: "Only one debug line is left. I'll remove it.",
    change: ["    Console.WriteLine(command.Id);\n", ""],
    check: "dotnet test", failure: "Failed: 1", success: "Passed! - Failed: 0, Passed: 211",
    closing: "I removed the debug line. All 211 tests pass.",
  },
  {
    id: "tax-rounding", title: "Fix tax rounding on split shipments", project: "orders-api", daysAgo: 9, hour: 14, outcome: "failing",
    prompt: "Tax is off by a cent on orders that ship in two boxes.",
    search: "CalculateTax", file: "src/Tax/TaxCalculator.cs",
    code: "public decimal CalculateTax(IEnumerable<Shipment> shipments) =>\n    shipments.Sum(s => Math.Round(s.Subtotal * Rate, 2));",
    plan: "Each shipment is rounded on its own. I'll round the total instead.",
    change: ["Sum(s => Math.Round(s.Subtotal * Rate, 2))", "Math.Round(Sum(s => s.Subtotal * Rate), 2)"],
    check: "dotnet test", failure: "Failed TaxCalculatorTests.SplitShipment\n  Expected: 8.25\n  Actual:   8.26", success: "",
    closing: "Tax is now rounded once per order, which fixes the split shipment case.",
  },
  {
    id: "image-lazy", title: "Lazy load product images", project: "storefront", daysAgo: 11, hour: 15, outcome: "passed",
    prompt: "Lazy load the product images below the fold.",
    search: "ProductImage", file: "src/products/ProductImage.tsx",
    code: "export const ProductImage = ({ src, alt }: Props) => <img src={src} alt={alt} />;",
    plan: "The browser can do this with the loading attribute.",
    change: ["<img src={src}", "<img loading=\"lazy\" src={src}"],
    check: "npm test", failure: "", success: "Tests: 86 passed, 86 total",
    closing: "Product images now load as they come into view. All 86 tests pass.",
  },
  {
    id: "node-upgrade", title: "Upgrade the storefront to Node 24", project: "storefront", daysAgo: 12, hour: 12, outcome: "recovered",
    prompt: "Move the storefront to Node 24.",
    search: "\"node\":", file: "package.json",
    code: "{\n  \"engines\": { \"node\": \">=20\" }\n}",
    plan: "I'll raise the engine version, then see what the build says.",
    change: ["\">=20\"", "\">=24\""],
    check: "npm run build", failure: "error: image-tools requires a rebuild for this Node version", success: "Build finished in 84 s",
    closing: "The storefront builds on Node 24.",
  },
];
