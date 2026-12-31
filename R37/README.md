# FAIRINO FR5 · R37 / Wieland N9 · mini-pc

**3.7.2-productie.4** werkt de bestaande productie-HMI bij. De [R37_AUTO.lua](HMI/hmi/r37-host/dist/R37_AUTO.lua) is gelijk aan productie.1, .2 en .3. Controleer bij een oudere installatie de bijbehorende Lua en puntentabel. Deze kandidaat is in simulatie beproefd. De mini-pc en de FR5 zijn niet gewijzigd.

[Beoordeling per knop](KNOPPEN.md) · Een al actieve SI/ACT bij opstarten hoeft na een nieuw bevestigde Wieland Stop niet meer te leiden tot ontbrekende toegang en reset. Een vervallen ventielkeuze door uitsluitend gewijzigde filtervoorraad vóór verzending vergrendelt de rest van de sessie niet meer. Het aantalwiel volgt de voorbereide order.

**[Bediening, installatie en herstel](MINIPC.md)** · [Testverslag](SIMULATIE.md) · [Overdracht aan de FR5](HMI/hmi/r37-local-production.mjs)

Kies bij lokaal toezicht eenmalig `CEL PRODUCTIE`. Na onderhoud kies je op het paneel het aantal en **Order voorbereiden**. **Lua starten** vraagt het geladen programma aan op de controller. Modus en aandrijvingen blijven de verantwoordelijkheid van de lokale bediener. Na aantalbevestiging volgen **Order vrijgeven** en **Start productie**. De Lua herkent de ondersteunde Modbus-retourtypen bij normale opdrachten.

De Q4-klok blijft tijdens de order doorlopen. De verbindingstermijn bij opstarten en de controles op communicatieverlies blijven gelden. Na een normaal afgeronde order van 1 tot 250 stuks kies je op het paneel **Volgende order**. Bij doorlopend lokaal toezicht blijft dezelfde aanmelding geldig. Elke order krijgt een eigen startkeuze. Na een onderbreking of cyclusstop geldt de normale afronding niet.

Na een bevestigde eindorder ondersteunt de lokale stoproute ook toegang om bij te vullen. De bestaande onderhoudscontrole verwacht handmodus, aandrijvingen uit en stilstand op P001. De productie-HMI vraagt geen moduswisseling aan. Ook zonder filtervoorraad kan de operator de bewaakte stoproute gebruiken.

Bij normale toegang na Wieland Stop blijven DO16 en de toevoer vóór V1 aan. De HMI vraagt toegang via DO11. Wieland beslist over KU. De afzonderlijke stationsbron is nodig voor de andere deurroute met uitgeschakelde voeding of bij keuze voor externe stationsbediening.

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

De map `simulatie` bevat historische resultaten. De actuele tests en de grenzen van de simulatie staan in [SIMULATIE.md](SIMULATIE.md). De bestanden buiten R37 horen bij de oudere HMI.

## Meegeleverde tests opnieuw uitvoeren

De [uitgebreide testset](controles/) controleert onder meer deurvoorwaarden, asstand, productiestart, terugmelding, uitgangen en verbindingsverlies. De importpaden verwijzen naar de meegeleverde HMI. De volledige lokale proefomgeving met de browser en alle 14 groepen valt buiten deze publicatie.

Voer vanuit deze map op Linux met Node.js vanaf 20.3, texlua en Bubblewrap uit. Het script gebruikt een geïsoleerde netwerkruimte en koppelt de bron alleen-lezen aan.

```sh
sha256sum -c SHA256SUMS
python3 -IB controles/test_install.py
texlua controles/lua-proces.lua
texlua controles/klok.lua
bash check.sh --test-concurrency=1 controles/*.test.mjs controles/laat-bericht.mjs controles/order-keten.mjs
```
