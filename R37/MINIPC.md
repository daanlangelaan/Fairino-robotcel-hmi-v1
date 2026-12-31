# R37 op de mini-pc

**Versie 3.7.1-minipc.2 is in simulatie getest. Er is niets op de cel geïnstalleerd.** De Lua in deze HMI is gelijk aan de [uitlezing van de FR5 op 31 december](https://github.com/daanlangelaan/Fairino-robotcel-hmi-v1/blob/c9fc6b66f43a8c1cd1265479856543f8b90a932c/MiniPC-R37/README.md). De oude HMI-kopie met hash 6730718a is vervangen. Daarvoor is geen robotupload nodig. De simulatie van het proces en de tests van de stationsverbinding staan hieronder.

De installatieprocedure wisselt uitsluitend de HMI. De nieuwe [stationsdienst](HMI/tools/station-service.mjs) koppelt een lokale gegevensbron aan de bestaande HMI. De [systemd-unit](HMI/deploy/systemd/fairino-hmi-station.service) is nog niet geactiveerd. Een fysieke leverancier van de metingen en startbevestiging ontbreekt in de beschikbare MiniPC-export. Deze versie alleen lost de bediening van deur en productie op de echte cel dus nog niet op.

Dit is een update voor een bestaande installatie. Begin met de controle. Deze leest het lokale profiel en de pakketbestanden. Ze bedient de machine niet. De bestanden in de hoofdmap van de repository horen bij een oudere HMI. Gebruik uitsluitend de map R37 van deze branch.

## 1 · Controleren

Voer dit uit op de mini-pc. Bij een al uitgepakte download volstaat de stap vanaf de map R37.

```bash
git clone --single-branch --branch codex/r37-mini-pc https://github.com/daanlangelaan/Fairino-robotcel-hmi-v1.git r37-update
cd r37-update/R37
sha256sum --quiet -c SHA256SUMS
sudo python3 -I minipc.py check
```

De update gebruikt systemd, de bestaande dienst `fairino-hmi.service`, gebruiker en groep `fairino`, Python 3 en Node vanaf 20.3 op `/usr/bin/node`. Het bestaande toezichtvenster werkt lokaal onder de gebruiker `longus` op de actieve X11-sessie van seat0. De browser gebruikt [de lokale HMI](http://127.0.0.1:8787/). Er zijn geen nieuwe npm-pakketten nodig.

| Controle | Wat de update gebruikt |
|---|---|
| Dienst en camera | De geïnstalleerde units blijven staan. Controleer afwijkingen met het [dienstbestand](HMI/deploy/systemd/fairino-hmi.service). |
| Lokale instellingen | Vergelijk `/etc/fairino-hmi.env` met [r37.env.example](HMI/deploy/systemd/r37.env.example). Het voorbeeld bevat geen bruikbaar M31-adres. |
| M31 | De installer controleert de bestaande lokale identiteit en bewaart bij de eerste installatie een aparte kopie in `/etc/fairino-hmi-n9.mac`. Bij verschil stopt de installatie. De HMI blijft de werkelijke module bij het uitlezen controleren. |
| N9 | Het bestaande `/etc/fairino-hmi-n9-session.json` bevat onder andere de projectspecifieke beoordeling, revisie en vijf stopwoorden. De update maakt hier geen waarden voor aan. |
| FR5 | De controle vergelijkt de twee **meegeleverde** bestanden met het [manifest](HMI/hmi/r37-host/dist/manifest.json). De versies op de controller moeten afzonderlijk overeenkomen. Er wordt niets naar de robot geüpload. |
| Station | De onafhankelijke bron op `/run/fairino-hmi-n9-input.sock` levert live deurvoorwaarden en de productieoverdracht. De controle meldt de aanwezigheid van de socket. De HMI laat zien of er bruikbare metingen binnenkomen. |

Ontbreekt de stationsbron, dan blijven de gekoppelde functies voor deur en automatische productie onbeschikbaar. Het venster voor lokaal toezicht op `/run/fairino-hmi-n9-custody.sock` heeft een andere taak. Het ondersteunt de kast en het onderhoud. De meegeleverde simulatie levert geen veldgegevens.

## Een nieuwe export vergelijken

Deze optionele opdracht leest lokale bestanden. Het tweede bestand mag je weglaten als er geen binaire uitvoer van de punttabel is. De vergelijking geeft dan ook aan dat alleen de Lua is gecontroleerd. Bij een afwijkend SQLite-bestand geeft de controle zo mogelijk apart aan welke punten of velden verschillen. De bestandsvergelijking blijft bij een verschil negatief.

```bash
python3 -I minipc.py compare /pad/naar/R37_AUTO.lua /pad/naar/point_table_R37_ALL_VM.db
```

De 110 referentiepunten komen overeen volgens de export. Er is één extra punt op de controller. De vergelijking van de actieve punten op 31 december is geen nieuwe bytevergelijking van de database. Bij **Ingebruikname** zie je de HMI-referentie. Pas bij een actuele sessie met de overeenkomstige bron en tabel verschijnt de sessiebevestiging.

**Procesfout 212** komt uit de Lua. De droogpositie op M31 DI13 moet eerst vrij zijn, na plaatsen op R37P081 bezet en na doorschuiven bij R37P086 weer vrij. Een blijvend lage ingang blokkeert de beginstand niet, maar wel de vervolgstap na plaatsing. Wieland I13 heeft een andere functie en hoort bij de terugmelding van de slotrelais.

## 2 · Wisselen bij buiten bedrijf gestelde cel

Gebruik dit alleen in een onderhoudsmoment. Sluit het lokale toezichtvenster en zorg dat er geen actieve bediening of lopend programma is. De installer weigert een wissel bij een actieve HMI of openstaande transacties. De bestaande applicatiemap verhuist in zijn geheel naar een gedateerde back-up. Eigen toevoegingen in die map staan daarna alleen nog in de back-up. Controleer die vooraf. De installer laat de instellingen in /etc en de registraties in /var/lib staan.

```bash
sudo systemctl stop fairino-hmi.service
sudo python3 -I minipc.py install
```

Ga na een geslaagde installatie verder. Bewaar de afgedrukte herstelopdracht.

```bash
sudo systemctl start fairino-hmi.service
python3 -I minipc.py status
```

De statusopdracht leest één lokaal HMI-bericht. Controleer versie 3.7.1-minipc.2, de verbindingen en de actieve fase. Bij een opstartfout geeft `sudo journalctl -u fairino-hmi.service -n 40 --no-pager` de lokale fout. Verwijder geen openstaande registraties.

## 3 · Bediening

Op de bedienpagina staat onder **Ingebruikname** welke bron of terugmelding ontbreekt. De kastknoppen werken met dezelfde afzonderlijke bevestigingen en teruglezingen als in R37. Er is geen automatische opdracht bij opstarten, vernieuwen of verbindingsherstel.

Het lokale toezichtvenster opent via de bestaande terminal op de mini-pc.

```bash
sudo /usr/bin/dash /opt/fairino-robotcel-hmi/hmi/n9-ei-local.sh
```

Het venster toont een verklaring die past bij de gemeten toevoer. Bevestig die uitsluitend als de beschreven toestand ter plaatse klopt. DI12 zit vóór V1. Een gemeten hoge SI/ACT bij het starten van de HMI geeft geen bestaande ventielsessie terug. De onderhoudsbediening hoort bij de in dezelfde sessie bevestigde Wieland Start. Het sluiten van het venster is geen stopopdracht.

Bij een bevestigde Wieland Stop met vrije procesuitgangen kan de lokale bediening nu terug naar een afzonderlijke reset. Daarvoor gebruikt de HMI een nieuwe lokale bevestiging van fysieke luchtisolatie, actuele FR5-stilstand en het bij dezelfde Stop behorende N9-beeld. Een achtergebleven uitgang of onzekere opdracht wordt niet gewist. Reset start geen programma. De grijper toont DI3, DI4 en DI5 apart. Een uitgangsterugmelding bewijst geen grip.

## Herstel

Zet de cel buiten bedrijf, sluit het toezichtvenster en stop de dienst. Gebruik de bij het installeren getoonde opdracht met de werkelijke back-upnaam. De vorige applicatiemap komt terug. Ook de vervangen versie blijft bewaard. Start daarna de dienst zelf en controleer de status. De afzonderlijke lokale identiteit blijft bewaard voor een volgende update.

## Offline controles

```bash
python3 -IB controles/test_install.py
texlua controles/lua-proces.lua
bash check.sh --test-concurrency=1 controles/*.test.mjs controles/laat-bericht.mjs
```

De Python-tests gebruiken tijdelijke mappen. De Lua-proef werkt met texlua of Lua 5.3/5.4. Ze draait de scanner en de orderverwerking uit de controllerbron met gemodelleerde signalen, klok en bewegingen. De netwerkstart en fysieke bewegingen vallen buiten die proef. De Node-tests gebruiken onder meer een gemodelleerde FR5, M31 en N9. Het shellscript vereist Bubblewrap en een systeeminstallatie van Node. Testgegevens worden niet met de HMI geïnstalleerd.
