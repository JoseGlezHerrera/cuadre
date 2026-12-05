<p align="right"><a href="README.md">Español</a> · <b>English</b></p>

<p align="center">
  <img src="docs/assets/icono.svg" width="88" height="88" alt="" />
</p>

<h1 align="center">Cuadre</h1>

<p align="center">
  <b>Your banks and your broker in one app: how much you have left each month, how your portfolio is doing and how much tax you will owe, without your transactions ever leaving your phone.</b>
</p>

<p align="center">
  <a href="https://github.com/JoseGlezHerrera/cuadre/actions/workflows/ci.yml"><img src="https://github.com/JoseGlezHerrera/cuadre/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <!-- TODO(Play): once the app is published, add the official "Get it on Google Play" badge here, linked to its listing -->
</p>

<p align="center">
  <a href="https://joseglezherrera.github.io/cuadre/app/"><b>Try it in your browser</b></a>
  &nbsp;·&nbsp; Coming&nbsp;soon&nbsp;to&nbsp;Google&nbsp;Play &nbsp;·&nbsp;
  <a href="https://joseglezherrera.github.io/cuadre/privacidad.html">Privacy</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/portada-oscuro.webp" />
    <img src="docs/assets/portada-claro.webp" width="100%" alt="Three Cuadre screens with sample data: the May summary, with €272.41 left over; the portfolio, worth €1,596.39 with €82.79 of unrealised gains; and the tax screen, with €9.62 to pay on savings income." />
  </picture>
</p>

> Cuadre is in Spanish and built for people in Spain: Spanish banks, Trade Republic and the Spanish income tax return (la Renta).

## What is Cuadre?

Your salary lands in one bank, you pay with a card from another and you invest through a broker, and no app shows you the whole picture. Cuadre reads the statements you can already download from each of them and puts it all together: what you spend, what you save, how your investments are doing and what you will owe the tax office. Everything is calculated on your phone, with no sign-up and without giving away your bank passwords.

## What you can do

### Keep your spending under control

- **How much you had left each month**, with income and spending, investments kept apart, and transfers between your own accounts not counted as spending.
- **Alerts when something is out of the ordinary**, such as "Eating out: 77% above your average", plus how much of your income you saved.
- **Your last six months** at a glance and your **recurring charges**: rent, the gym, subscriptions.
- **Automatic categories** you can fix with one tap and turn into rules for everything you import later. With search, filters and undo.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/gastos-oscuro.webp" />
    <img src="docs/assets/gastos-claro.webp" width="600" alt="Monthly alerts (eating out 77% above your average), the chart of the last six months and the list of transactions grouped by day, with search and filters." />
  </picture>
</p>

### See how your portfolio is doing

- **Value, cost and gain** of every position, with FIFO cost including fees, plus what you have already made from your sales.
- **Automatic prices, if you want them (Android).** With online quotes turned on, your portfolio value and today's change update on their own, with a 15 to 20 minute delay and always showing how recent each price is. Outside market hours, the last close with "market closed". If you don't turn them on, you enter the price yourself.
- **Allocation** of your portfolio and **annual return** (IRR) once you have been investing for a year.
- **What if I sell?**: what would land in your account and what you would really make after the broker fee and Spanish income tax. Also the break-even price, the price you need to make the profit you want, and a warning if the two-month rule applies.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/cartera-oscuro.webp" />
    <img src="docs/assets/cartera-claro.webp" width="600" alt="Positions with automatic prices: one trades in Frankfurt, with a price from 20 minutes ago and today's rise, and another in the US with the market closed and the ECB exchange rate. Next to it, the What if I sell? sheet with the automatic price: €444.50 would land in your account and you would make €157.14 after tax." />
  </picture>
</p>

### Invest every month without logging anything

- **Set it up once:** "€50 a month in your ETF, on the 2nd". Cuadre logs each purchase on its own, even if you don't open the app that day, marked as an estimate and with that day's price (with online quotes; otherwise, you enter it).
- **The way your broker does it:** if the day falls on a weekend or a holiday, the purchase moves to the next business day, and in shorter months, to the last day of the month.
- **No duplicates:** when you import your broker's statement, the real purchase replaces the estimate and the two never count twice. If one doesn't match, Cuadre shows it to you so you can decide.
- **Pausing, editing or deleting** a plan doesn't touch what has already been logged.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/planes-oscuro.webp" />
    <img src="docs/assets/planes-claro.webp" width="600" alt="The new investment plan sheet, with €50 on the 2nd of every month from 1 March, and the plan already active in the portfolio, with the next purchase on Tuesday 2 June." />
  </picture>
</p>

### Discover other securities

- **Search stocks, ETFs and indices** by name, ticker or ISIN. Each security shows up once, even if it trades on twenty exchanges, and on a euro market when there is one.
- **Its page:** price, today's change and a chart for one week, one month, one year or its full history. With a free EODHD key, the history covers the last year and there is no intraday chart.
- **Follow them** in a list with their price and today's change.
- **Log a purchase or create a plan** from its page, even if you don't own that security yet. The purchase goes into your portfolio as an estimate and, when you import your broker's statement, the real one replaces it.

Requires online quotes (Android only).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/buscador-oscuro.webp" />
    <img src="docs/assets/buscador-claro.webp" width="100%" alt="The search with one result, the security's page with its price, today's change and a one-year chart, and the list of securities you follow in the portfolio. Made-up prices, from the app's tests." />
  </picture>
</p>

### Get ready for your tax return

- **What you will owe on savings income**: interest, dividends and gains or losses from your sales (FIFO), with the estimated tax under the 19% to 30% brackets and the withholdings already taken.
- **Your marginal rate** and how far you are from the next bracket.
- **Losses that offset gains**: which positions you could sell at a loss to pay less this year, and how much you would save.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/renta-oscuro.webp" />
    <img src="docs/assets/renta-claro.webp" width="600" alt="Interest, dividends and gains from sales for the year, and a position that, sold at a loss, would save you €11.40 in tax." />
  </picture>
</p>

### All your accounts, up to date

- **Several banks at once.** Cuadre recognises each file by its content and never duplicates anything, even if you import the same period twice, or the same statement as Excel and as Norma 43.
- **Your transfers are not spending.** Mark which accounts are yours and money moved between them no longer counts as spending or income.
- **How up to date each account is** and, when the bank includes the balance, whether a stretch is missing between two imports.
- **Reminders on Android** so you don't forget to import ("30 days since you last imported CaixaBank"), with no amounts or balances on the lock screen.
- **Backups** whenever you want, restore and full deletion. If the saved data gets damaged, Cuadre detects it and does not overwrite it.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/cuentas-oscuro.webp" />
    <img src="docs/assets/cuentas-claro.webp" width="600" alt="The welcome screen, with the Import my transactions and Try with sample data buttons and how to get your transactions from each bank, and the status of your accounts in Settings." />
  </picture>
</p>

## Your money stays on your phone

Cuadre is built so you don't have to trust anyone with your transactions.

- **No accounts, no sign-up.** Open the app and use it.
- **No server.** Files are read on your phone and the data is stored in the app's private storage. Neither the developer nor anyone else can see it.
- **Your transactions never leave your phone.** The part of the app that handles your data cannot connect anywhere, and there are no ads, analytics or third-party SDKs.
- **Kept out of the cloud.** Your data is not included in Google's automatic backup and does not move to another phone on its own. You make backups yourself, whenever you want, and choose where to keep them.
- **No bank passwords.** You don't connect your account: you import the file your bank already gives you.

**The only exception is online quotes, and they are optional.** They are off by default and, before you turn them on, the app explains what is sent and to whom. If you turn them on, the only things that leave your phone are the codes of your securities (ISIN and ticker symbols), their currencies and what you type in the search: prices and searches go to EODHD, with your own key, and exchange rates to the European Central Bank. To price the purchases in your plans, the app asks for the closing prices of the last few weeks, never the dates of your purchases. Never amounts, shares, balances or transactions, and never in the background. When they are off, Cuadre doesn't connect to anything.

All the details are in the [privacy policy](https://joseglezherrera.github.io/cuadre/privacidad.html) (in Spanish, with a summary in English).

## Supported banks and brokers

Export your transactions as usual and Cuadre recognises the format by its content, not by the file extension.

| Provider | What you export | Status |
|---|---|---|
| **Trade Republic** | Transactions as CSV (Profile → Statements → Export transactions) | Available |
| **CaixaBank and imagin** | Account transactions as Excel or CSV | Available |
| **Revolut** | Statement as CSV | Available |
| **N26** | Transactions as CSV, from the website or the app | Available |
| **Any Spanish bank** | Norma 43 file ("cuaderno 43") from online banking | Available |
| **Any other bank** | CSV or Excel: the first time you say what each column is, and Cuadre remembers it | Available |

OFX, CAMT.053, `.ods`, PDF and password-protected Excel files can't be read yet: if you import one, Cuadre tells you what to export instead. These providers are named only to show which files Cuadre can read; Cuadre is not related to any of them.

## Get started in 3 steps

1. **Install Cuadre.** It will be on Google Play very soon. <!-- TODO(Play): link to the Google Play listing --> In the meantime, you can [try it in your browser](https://joseglezherrera.github.io/cuadre/app/) with sample data, without installing anything.
2. **Export your transactions** from your bank's app or website. The table above shows which file to download from each one; for Trade Republic, ideally since you opened the account.
3. **Share it with Cuadre.** On Android, tap Share on the file and pick Cuadre. You can also use Import inside the app.

Want to see it working before using your own data? When you open it, tap "Probar con datos de ejemplo" (try with sample data). And if you want automatic prices, turn on "Cotizaciones en línea" (online quotes) in Settings and paste your free EODHD key.

## FAQ

**Is it safe?**<br />
Your transactions never leave your phone: there is no server to send them to and no account to be stolen. They are stored in the app's private storage, out of the cloud backup, and Cuadre checks every imported file field by field before saving anything. If you turn on quotes, only the codes of your securities and what you search for leave the phone, and your EODHD key is stored encrypted in the phone's keystore. If you find a security issue, please report it privately as explained in [SECURITY.md](SECURITY.md).

**Is it free?**<br />
Yes. No ads, no subscriptions and no in-app purchases. Online quotes use your own EODHD key, which is free (20 requests a day); EODHD has paid plans if you want more, but Cuadre doesn't charge anything. If you find it useful, you can [support it](#support-cuadre).

**Do I need an account?**<br />
No. No account, no email and no bank passwords. Only if you want automatic prices do you need a free EODHD key.

**Which banks work?**<br />
Trade Republic, CaixaBank (and imagin), Revolut and N26 are recognised automatically, and so is Norma 43 from any Spanish bank. With any other bank that exports CSV or Excel, you tell Cuadre once what each column is. See the [table of banks](#supported-banks-and-brokers).

**What if I change phones?**<br />
Export a backup in Settings and restore it on the new phone. Cuadre does not store anything in the cloud on its own, on purpose.

**Does it work on iPhone?**<br />
Not for now. There is an Android app (7.0 or later) and a web version to try it in your browser.

**Does it replace my adviser or my tax return?**<br />
No. Cuadre gives you estimates so you know where you stand, but it is not financial or tax advice. It calculates Spanish income tax on savings for residents under the common regime and does not include losses from previous years or the international double taxation deduction. Always check against your draft return from the Spanish Tax Agency.

## Coming soon

- **Google Play:** the app is getting ready to be published there.

## Support Cuadre

Cuadre is free, has no ads and doesn't sell your data, because it never has it. If it saves you time or a scare at tax time, you can help:

- **Buy me a coffee.** <!-- TODO(tips): donation link (Ko-fi, Buy Me a Coffee, PayPal...) -->
- **Sponsor the project** with this repository's Sponsor button. <!-- TODO(tips): it shows up once .github/FUNDING.yml is filled in -->
- **For free:** star the repository, recommend it to someone who needs it or tell me what's broken.

## Contact and support

- **Something not working, or your bank isn't recognised?** Open an [issue on GitHub](https://github.com/JoseGlezHerrera/cuadre/issues) and describe what happens. Describe the file if needed, but never attach a real statement.
- **Email:** [jose.gonzalezh@protonmail.com](mailto:jose.gonzalezh@protonmail.com)
- **Security issues:** privately, as explained in [SECURITY.md](SECURITY.md).

## License and legal notice

© 2026 José Carlos González Herrera. This repository does not include a license file. <!-- TODO(licencia): pick a license and add LICENSE and its badge -->

Cuadre is an independent app: it is not affiliated with, sponsored or endorsed by Trade Republic Bank GmbH, CaixaBank, S.A., Revolut, N26 or any other company. Their names are used only to say which files Cuadre can read, and their trademarks belong to their owners. Calculations are estimates and are not financial or tax advice.

---

<p align="center">Made in the Canary Islands by José Carlos González Herrera</p>
<p align="center"><sub>Are you a developer? → <a href="docs/DESARROLLO.md">docs/DESARROLLO.md</a> (in Spanish)</sub></p>
