# FAIRINO FR5 · R37 / Wieland N9 · mini-pc

**3.7.1-minipc.1** · installatiekandidaat voor de bestaande Linux-HMI. Deze branch wijzigt de lokale bediening, de terugkeer na een bevestigde Stop en de weergave van de grijper. Ze bevat geen nieuwe robotbaan, veiligheidslogica of camera-service.

**[Installatie, controle en herstel](MINIPC.md)**

Deur en productiestart gebruiken de afzonderlijke stationsbron. Alleen het toezichtvenster levert die gegevens niet. Controleer eerst de bestaande installatie. De hieronder beschreven simulatie en de uitslagen in de map simulatie horen bij de oorspronkelijke versie.

## Herkomst van R37

Uitgangspunt is de geïntegreerde HMI-simulatie voor de Longus-cel. De bestanden buiten deze map komen van de oudere GitHub-versie op `main`.

**[Bekijk de blokkades per bediening](BLOKKADES.md)**

| Onderdeel | Bestand |
|---|---|
| Bedienpagina | [index.html](HMI/hmi/index.html), [app.js](HMI/hmi/app.js), [operator-view.mjs](HMI/hmi/operator-view.mjs) |
| Koppeling en opstart | [server.mjs](HMI/hmi/server.mjs), [cell-io.mjs](HMI/hmi/cell-io.mjs), [start-hmi.mjs](HMI/tools/start-hmi.mjs) |
| Signalen en sessie | [M31-kanaalnummers](HMI/hmi/m31-map.generated.mjs), [N9-toestand](HMI/hmi/n9-cabinet.mjs), [N9-opdrachten](HMI/hmi/n9-field-commands.mjs) |
| FR5 | [Gebundelde R37_AUTO.lua](HMI/hmi/r37-host/dist/R37_AUTO.lua), [punttabel](HMI/hmi/r37-host/point_table_R37_ALL_VM.db), [manifest](HMI/hmi/r37-host/dist/manifest.json) |
| Bewijs uit de simulatie | [Uitslag per groep](simulatie/uitslag.txt), [meetwaarden en tellingen](simulatie/resultaat.json), [originele runtime-ID](simulatie/originele-runtime.json) |

## Versie en afbakening

De testbasis was `3.7.0-startpuls.1`, N9 `74600EEB`. De gebundelde Lua heeft SHA-256 `6730718a01a31f7afdf47c53ac3d810c0b99005cd23af46cfefb42f8f2c8f9a9`. Gebruik `bundleSha` uit het manifest voor dit bestand. De puntentabel heeft SHA-256 `0156c359e59e7a2712836b0cf8cc3c0c1052256dc869b627d3b5ae75de981016`.

In de oorspronkelijke openbare kopie was alleen het vaste M31-MAC-adres in [n9-ei-test.mjs](HMI/hmi/n9-ei-test.mjs#L5) vervangen door het voorbeeldadres `02:00:00:00:00:01`. De identiteitsvergelijking zelf is behouden. Daardoor verschilt de openbare map van de oorspronkelijke runtime-ID. Git bewaart ook geen lege testmap. De [bestandscontroles](SHA256SUMS) horen bij deze publicatie. Er zijn geen lokale bedrijfsinstellingen, sessieregistraties of veldmetingen bijgevoegd.

De simulatie gebruikte een browser, de bestaande HMI, Lua en gemodelleerde communicatie en sensoren. Alle 14 groepen slaagden, waaronder 137 Node-tests. De koude reeks omvatte deurbediening, reset, voeding, Wieland Start en één product met 21 PTP-, 27 Lin- en 16 procesopdrachten. In de onderhoudsproef zijn alle tien richtingsknoppen getest. De twaalf combinaties komen uit zes filtermagazijnen en twee keerklepdispensers voor hetzelfde product. De proef met alle combinaties telde 563 bewegingen en 192 procesopdrachten.

De gegevens over installatie, koppeling en echte reacties zijn hiermee niet vastgesteld. De lokale bron van bedientoestemming en de FR5-, M31- en Wieland-terugmeldingen werden in de simulatie geleverd door testcode. De in deze map gebundelde Lua wijkt af van de historische `0655a126`. De oorspronkelijke export was een analyseversie.

## Meegeleverde tests opnieuw uitvoeren

De [uitgebreide testset](controles/) controleert onder meer deurvoorwaarden, asstand, productiestart, terugmelding, uitgangen en verbindingsverlies. De importpaden verwijzen naar de meegeleverde HMI. De volledige lokale proefomgeving met de browser en alle 14 groepen valt buiten deze publicatie.

Voer vanuit deze map op Linux met Node.js 20 en Bubblewrap uit. Het script gebruikt een geïsoleerde netwerkruimte en koppelt de bron alleen-lezen aan.

```sh
sha256sum -c SHA256SUMS
bash check.sh controles/*.test.mjs controles/laat-bericht.mjs
```
