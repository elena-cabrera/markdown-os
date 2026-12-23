---
title: "Constructs: every one"
tags: [a, b]
nested:
  Key: v   # a comment
---

Setext heading
==============

Second level
---

## Closing hashes ##

#   Spaced   #

Paragraph with *em*, _em_, **strong**, __strong__, ***both***, ~~strike~~, `code`,
`` a`b ``, a hard break with spaces  
and with a backslash\
and a soft break. Escapes \* \_ \[x\] \$5, entities &copy; &amp; &lt;tag&gt; &#35;.
snake_case_name, a * b * c, 2*3, costs $5 and $10, C# and #hashtag, a < b > c.

Inline math $e^{i\pi}+1=0$, $`a $ b`$ and $$x^2$$. Footnote[^note] and [^missing].

[inline](https://example.com "Title") [ref][label] [collapsed][] [label] <https://auto.link>
https://bare.example.com www.example.com mail@example.com ![img](a.png 'single') ![ref img][label]
<img src="a.png" width="200" alt="sized"> H<sub>2</sub>O x<sup>2</sup> <kbd>Ctrl</kbd> <!-- note -->
[unsafe](javascript:alert(1)) [file](file:///etc/passwd) <span style="color:red">red</span><br>
line after br.

[label]: https://example.com/label "Label title"
[collapsed]: <https://example.com/with space>

[^note]: The note,
    continued.

* star
* list
    * nested four
        * deeper

+ plus
+ list

3. three
4. four

1) paren
2) paren

- loose

- list
  with continuation

  and a second paragraph

- [ ] task
- [x] done
  - [X] nested done
-
- [ ]

> quote
continued lazily
>
>> nested
> - list in quote
>   ```js
>   code in list in quote
>   ```

> [!WARNING]
> Careful.

> [!tip]
>
> Spaced tip.

***
___
- - -

| Left | Center | Right | Plain |
|:-----|:------:|------:|-------|
| a \| b | `c \| d` | **e** | $|x|$ |
|  short | | x |

~~~python
x = 1
~~~

````md
```js
inner
```
````

```js title="a.js" {1,2}
const x = 1;
```

```

trailing blank above and below

```

    indented code
    line 2

```mermaid
graph TD
  A[Start] --> B{Is it?}
```

$$
\int_0^1 x\,dx
$$

$$E = mc^2$$

<details>
<summary>More</summary>

Hidden **markdown**.

</details>

<div align="center">
  <b>centered</b>
</div>

Term
: not a definition list

Final paragraph without newline
