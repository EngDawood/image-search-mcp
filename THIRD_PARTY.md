# Third-party attributions

This project is MIT-licensed (see `LICENSE`). It borrows patterns from the
following MIT-licensed projects; their license notices are reproduced below
as required by the MIT license.

## iolab-mcp-collection — `servers/wikimedia-mcp`

- Source: https://github.com/bradwindy/iolab-mcp-collection
- License: MIT
- Borrowed: the Commons Action API call shape (`generator=search`,
  `gsrnamespace=6`, `prop=imageinfo`, `iiprop=url|size|mime|extmetadata`,
  `iiextmetadatafilter`), the `filetype:` search prefix, sorting generator
  results by `index`, the `extmetadata` attribution reader (including the
  observation that `Artist` is sometimes a raw HTML anchor), and the
  `File:` title normalisation.

> MIT License
>
> Copyright (c) 2026 bradwindy
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## wikipedia-recent-changes-mcp — Worker skeleton

- Source: https://github.com/guptaprakhariitr/wikipedia-recent-changes-mcp
- License: MIT
- Borrowed: the plain-`fetch` Worker shape (health route, CORS headers,
  JSON-RPC dispatch) and the hand-rolled `McpServer` handler structure.
  Its billing, auth, checkout, and Dodo Payments code was NOT used: this
  server is public, keyless, and has no tiers.

> MIT License
>
> Copyright (c) 2026 wikipedia-recent-changes-mcp contributors
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## wikimedia-image-search-mcp

- Source: https://github.com/yanexr/wikimedia-image-search-mcp
- License: MIT
- Borrowed: the Commons search + metadata pattern (search, then `imageinfo`
  with `extmetadata`). Its thumbnail-composite idea (merging thumbnails into
  one grid image) is intentionally NOT built here — compositing images is
  not practical inside a Worker.

> MIT License
>
> Copyright (c) 2025 yanexr
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.
