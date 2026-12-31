# R37 op de MiniPC · 31 december 2026

**[Waar komen deur, K1, perslucht, ordervrijgave en Start vandaan?](HERKOMST.md)**

Deze map is een geanonimiseerde bronkopie van de geïnstalleerde software. Installatie op 30 december om 22.14 CET. Gebruikte runtime-ID vóór anonimisering `ee7c3feb751e3197138dcd1164efdf57f3efa12c6cbe30e2539c19833912b459`. Dit ID is opnieuw berekend op de MiniPC met [runtimeId](systeem/installatie/hmi-files.mjs#L19). De bron kwam overeen met de bewaarde oplevering. De installatie bevat bovendien het bestand [.n9-diagnostics-only](HMI/.n9-diagnostics-only). De eerder gepubliceerde [simulatieversie](https://github.com/daanlangelaan/Fairino-robotcel-hmi-v1/tree/codex/r37-hmi-blokkades/R37) heeft een ander runtime-ID.

| Map | Herkomst |
|---|---|
| [HMI](HMI) | Alle 114 bestanden uit de programmamap van de actieve HMI-dienst. De lege map `tests` wordt door Git niet bewaard. |
| [M31-monitor](M31-monitor) | Afzonderlijke geïnstalleerde monitor uit `/opt/fairino-m31-monitor`. Enkele modules verschillen van die van de HMI. |
| [Systemd](systeem/systemd) | De drie werkelijke units voor HMI, camera en M31-monitor. Geen aanvullende systemd-instellingen voor deze drie aangetroffen. |
| [Desktop](systeem/desktop) | HMI-autostart, lokaal toezicht en bijbehorende startbestanden. |
| [Configuratievoorbeelden](systeem/config) | Sleutels uit de twee gebruikte omgevingsbestanden en de lokale N9-configuratie. Netwerkadressen zijn documentatieadressen. Camera-instellingen zijn voorbeelden. De M31-identiteit en beoordelingsreferentie zijn weggelaten. |
| [Installatiebronnen](systeem/installatie) | [Bestandsselectie, controle en voorbereiding](systeem/installatie/hmi-files.mjs) en [installatiescript van de M31-monitor](systeem/installatie/install-m31-monitor.sh) uit de ontwikkelmap. De [eerdere updater](systeem/installatie/vervallen) is buiten gebruik en als tekst opgenomen. Het eenmalige plaatsingsscript van 30 december 22.14 is niet als apart bestand teruggevonden. |
| [FR5](FR5) | Lokale bronkopie met exact dezelfde SHA-256 als het uitgelezen controllerbestand. |
| [Controle](controle) | Gereduceerde, alleen-lezen vergelijking. Geen ruwe invoer, sessiegegevens of bedienlogboeken. |

## Welke bestanden horen bij de FR5?

Bij de [alleen-lezen controle](controle/FR5-status.json) van 31 december om 15.15 CET meldde de HMI via RPC dat `/fruser/R37_AUTO.lua` geselecteerd was. De WebApp-uitlezing met `get_lua_data` is op lengte en SHA-256 vergeleken met de lokale bron. De naam is gelijk aan die in de HMI. De inhoud verschilt.

| Bestand | SHA-256 |
|---|---|
| [FR5 · R37_AUTO.lua](FR5/R37_AUTO.lua) | `0655a126aab9a66aba7f65a4b3a9fc96a3fc614cb0de12ca8a0034fee97c4497` |
| [MiniPC · R37_AUTO.lua](HMI/hmi/r37-host/dist/R37_AUTO.lua) | `6730718a01a31f7afdf47c53ac3d810c0b99005cd23af46cfefb42f8f2c8f9a9` |
| [point_table_R37_ALL_VM.db](HMI/hmi/r37-host/point_table_R37_ALL_VM.db) | `0156c359e59e7a2712836b0cf8cc3c0c1052256dc869b627d3b5ae75de981016` |

De [Lua-vergelijking](controle/Lua-verschil.json) telt 63 gewijzigde regels. De controllerbron gebruikt DI13 voor de wachtrij. De MiniPC-referentie verwijdert die controle bij aanvang en in 60 stappen en wijzigt de declaratie en bronbinding. De bewegingen zijn gelijk. Vergelijk bij de gebundelde Lua met `bundleSha` uit het [manifest](HMI/hmi/r37-host/dist/manifest.json).

Het tabelbestand is op 29 december na import bytegelijk teruggelezen en geselecteerd. Op 31 december is de **actieve puntinhoud** via `get_points` vergeleken. Alle velden van 110 van 110 referentiepunten komen overeen, inclusief alle 104 gebruikte routepunten. Daarnaast is er één extra punt, ook na uitsluiting van `CurrentPos`. De extra registratie is niet meegeleverd. De hash in de tabel hoort bij het oorspronkelijke bestand. Er is bij deze controle geen nieuwe bytekopie van de actieve database opgehaald.

## Gebruik voor analyse

De openbare kopie bevat vervangende apparaat- en gebruikersgegevens. De controle op het lege apparaatadres is gelijkwaardig uitgeschreven zonder adresliteral. De geïnstalleerde rechten, geheime waarden, lokale beoordelingen, netwerkconfiguratie en procesregistraties zijn niet overgenomen. Gebruik de bestanden als bron voor analyse. Deze branch is geen uitrolpakket. Er zijn geen diensten gewijzigd en geen opdrachten aan de cel gegeven.

Controleer vanuit deze map de gepubliceerde bestandsinhoud met `sha256sum -c SHA256SUMS`.
