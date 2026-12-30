# XR-тестирование «ПУПС» · автоматический mock-стенд

- **Дата:** 29.12.2026
- **Ветка / база:** `review/iter4-xr` от `main` `d3599bf`
- **Файлы итерации:** `tests/xr-mock.spec.ts` (новый), `tests/xr-helpers.ts` (новый), `docs/XR_TESTING.md` (этот отчёт). `src/`, `index.html`, `style.css`, `package.json`, `playwright.config.ts` и существующие тесты не изменялись.
- **Окружение:** Linux, Node v24.22.2, Playwright 1.66.1, `/usr/bin/google-chrome` headless (`--no-sandbox --ignore-gpu-blocklist --enable-webgl --use-gl=angle --use-angle=swiftshader`), production-сборка `npm run build`, `?quality=low`. Локальный прогон — через отдельный preview на свободном порту `4271` (временный конфиг вне репозитория), чтобы не конфликтовать с чужими портами; сам spec использует `baseURL`/`webServer` из `playwright.config.ts` и в общем прогоне идёт на `127.0.0.1:4173`.

## Методика: вариант A (полный фейковый WebXR)

В среде нет VR-железа и настоящего WebXR-рантайма, поэтому в `page.addInitScript` до загрузки модулей подменяется WebXR API:

- `navigator.xr` (`XRSystem`): `isSessionSupported('immersive-vr') → true`, `requestSession('immersive-vr')` возвращает фейковую `XRSession`.
- `XRSession`: `updateRenderState`, `requestReferenceSpace`, `requestAnimationFrame`/`cancelAnimationFrame`, `addEventListener`/`removeEventListener`, `inputSources` (2 контроллера с `gamepad.axes`), `end()`. Кадры идут по таймеру ~16 мс; перед каждым кадром вызываются тестовые позы/аниматор, затем колбэк Three.js.
- `XRFrame`: `getViewerPose` (две XR-вьюхи с позой головы `(0, 1.6, 0)` и перспективной проекционной матрицей), `getPose` (targetRay/grip позы контроллеров), `getJointPose` (суставы hand-tracking: `wrist`, `index-finger-metacarpal`, `pinky-finger-metacarpal`, `index-finger-phalanx-proximal`, `index-finger-tip`, `thumb-tip` и др.).
- `XRWebGLLayer`: фейковый слой с `framebuffer = null` (дефолтный framebuffer) и уменьшенным swapchain `256×160`; `XRWebGLBinding` отключён, `WebGLRenderingContext.prototype.makeXRCompatible` замокан.

Благодаря этому **реально исполняется** штатный `Three.js WebXRManager`, а не только поля `Game`:

1. `#btn-vr-title` → `Game.enterVR()` (`src/game/Game.ts:1873`) → `navigator.xr.requestSession` → `renderer.xr.setSession(session)` (`Game.ts:1887`): `WebXRManager` создаёт `XRWebGLLayer`, запрашивает reference space, запускает свой XR animation loop и эмитит `sessionstart`.
2. `sessionstart` → `Game.onXRStart()` (`Game.ts:1894`): переход с титула в `playing`, `xrActive`, `body.xr-active`, `playerRig` на полу, `onXRStart` обнуляет `xr.connected/selecting`, скрывает desktop-руки.
3. Каждый XR-кадр `WebXRManager.onAnimationFrame` обновляет `cameraXR` из `getViewerPose`, а `WebXRController.update` — матрицы `controllers[i]`, `grips[i]` и `handSpaces[i].joints` из `inputSources`, `frame.getPose` и `frame.getJointPose`; затем вызывается `Game.frame()` → `Game.updateXR(dt)` (`Game.ts:2041`) и `updateWorld`.
4. `session`-события `selectstart`/`selectend` проходят через `WebXRManager` → `controller.dispatchEvent` → `Game.onXRSelectStart(i)` / `onXRSelectEnd(i)` (`Game.ts:2170`, `2231`).
5. Внутри исполняются `Game.getXRPoint` (`2015`), `poseTrackedHand` (`1954`), `xrGestureTick` (`2145`), `Pups.pick`/`pickNear`/`beginGrab`/`dragGrab`/`endGrab`/`gentlePutDown` (`src/game/Pups.ts:580–820`), локомоция по `gamepad.axes` через `resolvePlayerMove` (`world.ts`).
6. `end()` фейковой сессии → `WebXRManager.onSessionEnd` → `sessionend` → `Game.onXREnd()` (`Game.ts:1918`): `cancelGrabSafely` → `Pups.gentlePutDown`, скрытие XR-ригов, `resolvePlayerMove`, восстановление desktop-камеры/FOV/размера через `resizeDesktop()`, `hud.enterGame(...)`, `showEnding()` при сне. `onResize` во время презентации игнорируется (`Game.ts:2329`).

### Ускорение под SwiftShader

На software WebGL полноразмерный XR-кадр занимает ~1–2 с, поэтому в стенде:

- swapchain фейкового `XRWebGLLayer` — `256×160`;
- первые **два** XR-кадра реально рисуются через `renderer.render` (в тесте 1 это проверяется счётчиком `__xrRealRenders ≥ 2`);
- после этого `renderer.render` пропускает только растрирование, а весь `WebXRManager`/`Game.frame`/`updateXR` продолжает идти на ~60 fps. Это тестовое ускорение не подменяет игровую логику XR-веток.

В тесте выхода из XR состояние сна (`progress.asleep`, `endingVariant`) выставляется напрямую, чтобы проверить ветку `onXREnd → showEnding()` без 4,5-секундной колыбельной; сам жест поглаживания/`lullabyProgress` проверяется отдельно в сценарии колыбели.

## Таблица сценариев

| # | Сценарий | Что проверяется | Статус |
|---|---|---|---|
| 1 | Доступность VR, вход и выход | `canVR=true`, кнопка «Играть в гарнитуре» видна; клик → `onXRStart`/`enterVR`: `phase=playing`, `xrActive`, `body.xr-active`, `isPresenting`, `playerRig.y=0`, desktop-руки скрыты, камера от XR-позы `y≈1.6`, реальные XR-кадры отрисованы; `onResize` во время сессии не трогает XR-canvas `256×160`; `session.end()` → `onXREnd`: `xrActive=false`, класс снят, XR-риги скрыты, desktop-камера/FOV/размер и `camera.aspect` восстановлены под новый viewport `900×560` | **pass** |
| 2 | Луч контроллера: захват, блокировка, покачивание, бережное опускание | `selectstart` правым контроллером по торсу → `pick` + `beginGrab` (`grab.anchorId=torso`); подъём → `carried`; `selectstart`/`selectend` левым контроллером игнорируются (`xr.selecting=1`, захват не снят); плавное покачивание ±6 см → `rockHalfCycles≥2`, цель `hold` и рост trust; опускание к столу и `selectend` → `endGrab`, без `cry` и без штрафа, `inCradle=false`, `selecting=null` | **pass** |
| 3 | Луч контроллера: перенос в колыбель + жест поглаживания | Захват торса, подъём, перенос луча к колыбели, `selectend` → `inCradle=true`, позиция у `(-2.9, -2.4)`, цель `cradle`; hand-tracking левой руки (`enableHands`) + движение указательного пальца над головой в колыбели → `xrGestureTick` в ветке `isInCradle` заполняет `lullabyProgress>0.03`, Пупс ещё не спит | **pass** |
| 4 | Hand-tracking: поза кисти, щипок, pickNear и щекотка | `enableHands(1)` → Three заполняет `handSpaces[1].joints` из `getJointPose`; `poseTrackedHand` строит корректный базис (кватернион ~180° вокруг Y), `trackedRigs[1]` виден, grip/line скрыты; смена расстояния thumb-tip↔index-tip меняет curl (`<0.4` → `>+0.2`); `pickNear` + `selectstart` рукой берёт торс; `updateXR` двигает цель по index-finger-tip → `carried`; возврат и `selectend` → отпускание без `cry`; колебания пальца над животом → `xrGestureTick` завершает `touch` и `tickle`, trust ≥48 | **pass** |
| 5 | XR-локомоция | Стик правого контроллера (`axes[3]=-1`) двигает `playerRig` со спавна `z=2.25` вперёд и останавливает у стола (`0.75 < z < 0.9`, `x≈0`); стик левого (`axes[2]=1`) уводит вправо до стены комнаты и клампится (`4.0 ≤ x ≤ 4.06`), `y=0` | **pass** |
| 6 | Выход из XR при активном захвате и после сна | Захват+подъём торса → `endSession()`: `grab=null`, `carried=false`, `falling=false`, `reaction≠cry`, trust не упал (`gentlePutDown` через `cancelGrabSafely`), XR-риги и презентация сняты, камера/размер восстановлены; повторный вход из паузы (`#btn-pause-vr`), `asleep=true` + `endSession()` → `endingShown=true`, экран финала виден, заголовок «Пупс уснул» | **pass** |

**Итог прогона:** `tests/xr-mock.spec.ts` — **6/6 passed** (~1.1 мин на загруженной машине; на чистом раннере быстрее). `npm run typecheck` — без ошибок, `npm test` — **22/22 passed**, `npm run build` — успешно. Существующие сценарии (`title-and-help`, `ui-polish`, `regressions`) прогнаны отдельно на свободном порту без правок конфига (результат — см. раздел «Регрессии» ниже).

## Найденные дефекты

**Подтверждённых дефектов XR-кода в покрытых сценариях не выявлено** — все 6 сценариев проходят без assertion-ошибок и без `pageerror`.

Статические наблюдения (не воспроизведены как баг, не блокируют итерацию):

- `src/game/Game.ts:174,1883`: поле `xrStartFromTitle` выставляется, но нигде не читается; `xrSaved` (`257,1899,1950`) сохраняется и очищается, но также не используется — мёртвое состояние, на поведение не влияет.
- `src/game/Game.ts:2176–2196`: в `onXRSelectStart` при раннем `return` (записка прочитана) `xr.selecting` остаётся равным индексу до `selectend`. В реальном WebXR `selectstart` всегда сопровождается `selectend`, поэтому это не подтверждено как баг; в покрытых сценариях не проявляется.

## Что остаётся непроверенным

- **Реальный WebXR API и шлем** (Chrome/OpenXR/SteamVR, Meta Quest, Pico и т.п.): получение разрешения на XR, реальный compositor/swapchain, стерео-рендер и позиционные позы головы/контроллеров, `local-floor`/`bounded-floor` на устройстве, `visibilityState`/потеря фокуса в шлеме.
- **Реальное hand-tracking железо**: шум и просадки суставов, разные реализации `XRHand` (наличие/отсутствие metacarpal-суставов), pinch-события Three (в игре используются собственные `selectstart`/`selectend` и оценка curl по thumb/index tip).
- **Профили контроллеров**: кнопки `gamepad.buttons`, squeeze, реальные осями стиков (в тестах подаются только `axes[2..3]`), вибрация/хаптика, несколько раскладок left/right.
- **XR-производительность и комфорт**: FPS в шлеме, foveation, latency, render scale, реальная стоимость hand-tracking, читаемость UI/текста в шлеме, пространственный звук. Стенд намеренно рисует XR-кадры в `256×160` и после первых двух кадров пропускает растеризацию.
- **Записки в XR** (наведение лучом/пальцем на `note1..note3`, ранний `return` в `onXRSelectStart`) — код ветки прочитан, но отдельный сценарий чтения записок в XR не добавлен.
- **Выход из XR при сне через полный игровой путь**: в тесте 6 сон выставлен напрямую; полный жест поглаживания до `asleep=true` в XR проверен только по росту `lullabyProgress` (тест 3), без ожидания 5,2-секундного перехода к финалу.

## Регрессии

- `npm run typecheck` — pass.
- `npm run build` — pass.
- `npm test` — 22/22 pass.
- `npx playwright test tests/xr-mock.spec.ts` — 6/6 pass.
- `title-and-help.spec.ts` + `ui-polish.spec.ts` + `regressions.spec.ts` — **10/10 passed** (2.0 мин), прогон на отдельном preview-порту `4271` с неизменённым конфигом репозитория.
- Суммарное время `tests/xr-mock.spec.ts` — ~66 с (в пределах бюджета 60–90 с; каждый сценарий ~10–13 с на загруженной машине).


## Итерация 9 · расширенные XR-действия

- Единый резолвер `src/game/actions.ts` используется XR-лучом и hand-tracking: рисунок, магнитофон, записка, Пупс, а во сне — укрывание одеялом и выход через дверь.
- В XR после засыпания не открывается DOM-экран финала: игрок остаётся в эпилоге, может укрыть Пупса (лучом или щипком), дойти до двери и выйти без снятия шлема; мировая подсказка `Xr_World_Menu_Hint` показывает доступное действие.
- Mock-сценарий `XR: рисунок и плёнка лучом, сон → укрывание одеялом → выход через дверь без снятия шлема` проверяет оба способа ввода. Ещё 3 сценария из PR #32 проверяют `XrPanel`, поворот правым стиком на 30°, чтение записок, луч-поглаживание без триггера, потерю контроллера и ошибку входа. Всего в `tests/xr-mock.spec.ts` 10 сценариев. Реальная гарнитура по-прежнему не проверялась.

## Итерация 10 · room-scale, чтение материалов и фильтр подсказок

- `playerWorldPos()` в XR использует `camera.getWorldPosition` (мировая голова), поэтому дверь, колыбель и ближайшие находки не зависят от смещения головы относительно `playerRig`.
- `XrPanel` показывает записку, рисунок (иллюстрация + текст) и расшифровку плёнки; `activeDocument` отдаёт `kind/id/title/text/caption` для тестов; триггер/щипок закрывает панель, подсказка `Xr_World_Menu_Hint` на это время скрыта.
- `updateXRHint` и `onXRSelectStart` используют общий фильтр `xrSlotReady`; потерянный контроллер не перекрывает подсказку активной руки; для руки текст начинается с «Щипок».
- Выход через дверь в XR откладывает DOM-экран `#exit-screen` до `sessionend` (`hud.exitOpen=false` в шлеме).
- В `tests/xr-mock.spec.ts` теперь **12 сценариев**: добавлены `XR room-scale: дверь и колыбель считаются по мировой позиции головы при разных смещениях и повороте` и `XR: потеря наведённого контроллера не перекрывает подсказку активной руки, для руки — «Щипок»`; расширен сценарий чтения рисунка/плёнки.

## Итерация 11 · раскладка документа и проекция подсказки

- `XrPanel.placeDocument` проверяет габариты панели в `ROOM`, высоту над столом, попадание читаемой области в NDC и отсутствие окклюзии статической геометрией (`Basement.occluderRoot`) в 9 точках центра/текста; ширина панели 0.78 м.
- `Xr_World_Menu_Hint` вынесен из `playerRig` в `scene` и позиционируется каждый кадр перед фактическим взглядом камеры (`viewer + forward*1.05 − up*0.11`); тест проверяет проекцию подсказки при `yaw=0/π/2/π` и для финального сообщения выхода.
- `xrSlotPoseReady` отделён от `xrSlotReady`: закрытие документа требует валидной позы подключённого слота, даже если его луч скрыт во время чтения. XR-тест удаляет обе позы контроллера 0 (target ray и grip), оставляя `connected=true`, и проверяет, что панель не закрывается до восстановления позы.
- В `tests/xr-mock.spec.ts` теперь **13 сценариев** (добавлен тест раскладки панели у стола вблизи и вдали); полный набор — **67 e2e**.

## Итерация 12 · overlay-fallback у стены

- При отсутствии мирового кандидата (комната/стол/обзор/окклюзия) `XrPanel` включает `placementMode='overlay'`: документ ставится по фактическому взгляду камеры на дистанции `0.75–1.3 м` (приоритет `1.15 м`), `material.depthTest=false`, `renderOrder=900`, так что панель рисуется поверх сцены и остаётся читаемой даже вплотную к стене.
- XR mock-тест `XR: записка II у правой стены читается вплотную и с отступом` проверяет `note2` из `(3.95, 1.6, 0.42)` (overlay) и `(3.2, 1.6, 0.42)` (world или overlay): заголовок/текст, центр и 9 точек текста впереди и в NDC; для world — отсутствие перекрытий, для overlay — `depthTest=false` и `renderOrder>0`.
- В `tests/xr-mock.spec.ts` теперь **14 сценариев**; полный набор — **68 e2e**.


## Глава II в XR

- В главе II XR-ветка `updateNightXR`/`handleNightXRSelect` использует мировую панель `Night_XR_Panel` и крупные кнопки `NightShiftScene.xrButtons` (позиция перед фактическим взглядом камеры). Кнопки нажимаются лучом контроллера и щипком tracked-hand (точка кончика указательного пальца), мировые цели тоже доступны лучом/щипком с тем же радиусом 1,6 м, что и на десктопе.
- Подтверждённые сценарии (`tests/night-shift-xr.spec.ts`):
  1. сон в XR → выход через дверь лучом → старт главы II в шлеме (`nightShift.active`, `stage=intro`, `xrVisible=true`, DOM-экран выхода скрыт); луч контроллера читает чек на мировой панели (DOM-модалка не открывается), щипок tracked-hand закрывает чек; луч контроллера нажимает мировую цель «Положить левую руку», щипок берёт прищепку; руки игрока скрыты (`handRigVisible=[false,false]`); выход из XR посреди главы сохраняет этап `clip`, включает `night-mode` и возвращает DOM-HUD; рестарт из паузы очищает главу и возвращает Пупса на стол;
  2. полный проход до секретного исхода в XR: на каждом этапе луч/щипок; итог показывается в мире (`xrButtons` содержит «Начать заново», `xrPanelText` — «Секретный финал»/«Тихий час для всех», DOM `#exit-screen` скрыт); рестарт мировой кнопкой возвращает игру к главе I, не снимая шлем.
- При выходе из XR во время открытого чека DOM-модалка восстанавливается в `onXREnd`, при входе в XR — закрывается; после `sessionend` на итоговом экране `showNightOutcomeNow` открывает обычный `#exit-screen` и ставит `exitShown=true`.
- Ограничения прежние: проверка через mock `WebXRManager`, не на физическом шлеме; реальные профили контроллеров, композитор и hand-tracking железо не проверялись.


## Глава III в XR

- `PeepholeScene` показывает в мире панель `КТО ТАМ? — Я` с целью/подсказкой/субтитрами/инвентарём/чек-строкой, 4:3-экран (кадр домофона / глаз / зеркальце / фото 3×4 / обратная сторона двери) и крупные мировые кнопки действий; луч контроллера и щипок tracked-hand выбирают кнопки, мировые цели двери/магнитофона проверяются с тем же радиусом близости.
- Сценарий `tests/night-shift-xr.spec.ts` → «XR: глава III — мировые кнопки, луч и щипок, смена XR/десктоп сохраняет этап, развязка в мире»: проход главы II лучом/щипком до выбора, три стука, hook главы III; проверка мировой кнопки «Посмотреть» и текста панели; выход из XR на этапе `ready` сохраняет `peephole.active/stage` и DOM-HUD с кнопкой «Посмотреть»; повторный вход в XR из паузы; глазок открывается лучом (экран 4:3 показывает пересвеченный подъезд, панель — «32 МАЯ» и объявление); у магнитофона щипок включает/опускает зеркальце, луч записывает стук; возврат к двери и «Посмотреть» запускает развязку: в мире показываются глаз, обратная сторона двери и чек, панель дублирует «DeepSeek. Выход выполнен. Вышел 1 из 1. В подвале осталось 1 из 1»; после завершения в XR мир показывает итог и кнопку «Начать заново», DOM-экран выхода откладывается до `sessionend`.
- Ограничения прежние: mock `WebXRManager`, не физический шлем; мировые 2D-текстуры на плоскостях рассчитаны на комфортную дистанцию 1.4 м.
