# Планы YXO

- [ ] Проверить запись на SoundCloud, Spotify, VK и TikTok. На YouTube и SampleFocus пишет.
- [ ] Проверить перетаскивание в FL Studio.

Не планируем: магазин Chrome, обход DRM, запись без кнопки Record, стемы, EQ, нарезку и смену скорости. Последнее удобнее в самой DAW.

## Разработка

```
npm install
npm test          # быстрые проверки
npm run test:e2e  # запись в настоящем Chrome, откроется окно
npm run release   # dist/yxo-<версия>.zip
```

Номер версии в `main` поднимаем только вместе с релизом: по нему расширение узнаёт об обновлении.

Правила оформления: [DESIGN.md](DESIGN.md).
