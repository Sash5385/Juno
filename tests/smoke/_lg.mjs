import { chromium } from '/opt/node-tools/node_modules/playwright/index.mjs'
const out = '/tmp/claude-0/s/113750034117/scratchpad/pp/'
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })
for (const [n, u] of [['lg-prev', 'https://juno-booking-admin--guest-prepay-t57ea0ht.web.app/'], ['lg-prev-demo', 'https://juno-booking-admin--guest-prepay-t57ea0ht.web.app/?demo=1'], ['lg-live', 'https://aldemi.com.ua/junoadmin/']]) {
  const p = await b.newPage({ viewport: { width: 1036, height: 737 } })
  await p.goto(u, { waitUntil: 'networkidle' }).catch(() => {}); await p.waitForTimeout(2500)
  await p.screenshot({ path: out + n + '.png' }); console.log(n, p.url()); await p.close()
}
await b.close()
