# OmO icon

- Source: `.github/assets/omo-icon-light.svg` in https://github.com/code-yeongyu/oh-my-openagent (the same file ships in the `omo-ai` npm package and is served as https://omo.dev/brand/omo-mark.svg).
- License: Sustainable Use License 1.0, copied in `LICENSE.md` here. It allows personal, non-commercial use and derivative works, provided the licensor's notices stay and modifications are stated. Use of the licensor's trademarks is subject to applicable law.
- Commercial use: the Sustainable Use License does not allow it. The rest of this repository is MIT, but before any commercial use, replace `app/src/main/res/drawable/omo_icon.xml` with art you may use that way (the eye positions in `OmoCharacter.kt`, `EYES`, are measured from this icon and need updating with it).
- Modifications: `app/src/main/res/drawable/omo_icon.xml` is the icon converted from SVG to an Android vector drawable. The app animates it (breathing, blinking eyelids drawn over the eyes, bouncing, tilting, an exclamation bubble); the artwork itself is unchanged.
