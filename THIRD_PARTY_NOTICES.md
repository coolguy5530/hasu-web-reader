# Third-party notices

Code in this repository that comes from other projects, with where it came from and its license. Each file keeps the
notice in its header too (CLAUDE.md).

## UnityChan SpringBone 1.1

- **Where:** `Assets/ThirdParty/UnityChanSpringBone/Runtime/` (the package's runtime, all of it, under its own assembly
  name `com.unity.animations.springbone`).
- **From:** https://github.com/unity3d-jp/UnityChanSpringBone at commit `9415071549aee47c094657d9ef5af239b96c201f`
  (`release/1.1`). LICENSE and LICENSE.md were re-read at that commit (2026-12-25), and both are MIT.
- **Why:** the game ships this package (its story costumes' hair and skirts: the MonoScripts in their bundles name
  `com.unity.animations.springbone` / `Unity.Animations.SpringBones`), and its scripts load missing without it (#75).
- **Changed:** `SpringBone.cs` declares the game's three added serialized fields (`springType`, `PrioritizePhysics`,
  `explicitlyChild`), so its costumes' data binds to them. Nothing else is changed.

```
MIT License

Copyright (c) 2018 Unity Technologies ApS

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

The repository's LICENSE (the commit's other copy, "Copyright (c) 2018 Unity Technologies") is the same MIT text.
