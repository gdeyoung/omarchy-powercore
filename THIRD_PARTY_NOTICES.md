# Third-party notices

PowerCore is MIT-licensed (see `LICENSE`). The files below incorporate code
from other MIT-licensed projects; their notices are reproduced here.

## Daferia/omarchy-lid-sleep

`lidsleep.sh` incorporates substantial parts of `bin/lid-sleep` from
[Daferia/omarchy-lid-sleep](https://github.com/Daferia/omarchy-lid-sleep),
pinned at commit
[`64eadcd07a534534efb041f33a49f6388f9af44c`](https://github.com/Daferia/omarchy-lid-sleep/commit/64eadcd07a534534efb041f33a49f6388f9af44c)
(2026-10-22).

- Upstream file: https://github.com/Daferia/omarchy-lid-sleep/blob/64eadcd07a534534efb041f33a49f6388f9af44c/bin/lid-sleep
- Upstream licence: https://github.com/Daferia/omarchy-lid-sleep/blob/64eadcd07a534534efb041f33a49f6388f9af44c/LICENSE

What PowerCore changed in its copy: a `system` mode that removes the
drop-ins; no `HandleLidSwitchDocked` line (the plugin's session inhibit lock
owns docked behavior); the hibernate delay as an integer minute count;
hibernate readiness also rejects zram-only swap; the sleep-logging hook is
opt-in (`logging on`) instead of installed with every mode; `remove` deletes
every root file the script writes.

### Upstream licence

The text below is the upstream repository's `LICENSE` at the pinned commit,
unchanged. The upstream file itself carries no copyright line; the notice
lives in its `LICENSE`.

```
MIT License

Copyright (c) 2026 Fabio Faria

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Omarchy (stock power panel)

`Model.js` `usageChart` is ported from the stock panel's
`shell/plugins/panels/power/Model.js` in
[omacom/omarchy](https://github.com/omacom/omarchy) (read with Omarchy
4.6.1): it turns the hourly battery history Omarchy's own battery service
writes into the 24 columns the panel draws. The chart geometry in
`Panel.qml` follows the stock panel's as well.

- Upstream file: https://github.com/omacom/omarchy/blob/quattro/shell/plugins/panels/power/Model.js
- Upstream licence: https://github.com/omacom/omarchy/blob/quattro/LICENSE

### Upstream licence

The text below is the upstream repository's `LICENSE`, unchanged.

```
Copyright (c) David Heinemeier Hansson

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
