# why-mismatch

**Finds the lines behind "Hydration failed because the server rendered HTML didn't match the client".**

![why-mismatch listing five lines of an app that render differently on the server and in the browser](assets/demo.svg)

```sh
npx github:waji200/why-mismatch
```

For Next.js. Run it in your project. It reads your source, needs no build, and changes nothing.

## Why

Client components run twice: once on the server to make the HTML, and again in the browser. If the two disagree, React throws the server's HTML away and starts over. Your visitor sees a flash, and you see an error that shows *what* differed, but not always *which line* did it. That line may be in a helper three files away.

Some of these you'll never see yourself. A date without a time zone matches as long as your laptop is both the server and the browser. It breaks for visitors in other countries.

## What it finds

- **Clocks and dice:** `new Date()`, `Date.now()`, `Math.random()`, `crypto.randomUUID()`, `nanoid()`
- **The browser:** `typeof window`, `localStorage`
- **Locale and time zone:** `toLocaleString()`, `toLocaleDateString()` without a time zone, `getHours()`, `format()` from date-fns
- **HTML that the browser rearranges:** a `<div>` in a `<p>`, a link in a link, a `<tr>` without `<tbody>`, also when one of them is inside another component

It follows your code through hooks, helpers, `useMemo` and `useState(() => …)`, and stays quiet when it's fine: in effects and handlers, behind a `mounted` flag, with `suppressHydrationWarning`, or in a component loaded with `ssr: false`.

## How sure is it?

There are [26 small cases](test/fixtures/cases) that ran in a real Next.js 16 app, with the server on UTC and a German browser in Karachi. The tests check that why-mismatch says yes and no [exactly where React did](test/fixtures/truth.json).

In a real app it finds more than your visitors will. A line that only runs after data has loaded in the browser can't disagree with the server, and it doesn't know when that is. Clocks that are only compared with something, like `Date.now() > deadline`, are counted but not shown unless you add `--all`.

Not every mismatch is in your code. Browser extensions that change the page cause the same error.

`--strict` exits with 1 when it finds something, `--only <file>` looks at one file, and `--json` is for scripts. If you want to catch them while the app runs, [why-hydration](https://www.npmjs.com/package/why-hydration) does that.

Want someone to fix the hydration errors in your app? [Hire me on Upwork](https://www.upwork.com/freelancers/~01bb8851350d60c242).

MIT © Wajahat Baig
