# Installatiebestanden

- [hmi-files.mjs](hmi-files.mjs) is de bestandsmodule uit de R37-ontwikkelmap. Het oorspronkelijke pad was `HMI/tools/hmi-files.mjs`. De module bepaalt het runtime-ID en bevat de stagingfunctie. In de geïnstalleerde programmamap staan alleen de drie [startbestanden](../../HMI/tools).
- [install-m31-monitor.sh](install-m31-monitor.sh) is de teruggevonden installatiescriptbron voor de afzonderlijke monitor. Deze verwacht de oorspronkelijke projectstructuur. De [werkelijk geplaatste monitor](../../M31-monitor) bevat andere versies van enkele modules dan de gewone HMI.
- De map [vervallen](vervallen) bevat de uitgeschakelde updater uit het bewaarde archief als tekst voor brononderzoek. Deze bestanden staan buiten de dienst. De installatie van 30 december is vastgelegd met een runtime-ID en plaatsingscontrole. De precieze eenmalige aanroep daarvan is niet als installatiebestand teruggevonden.
- [Systemd](../systemd) bevat de drie geïnstalleerde eenheden voor de celsoftware. Systeemtoegang op afstand en persoonlijke accountinstellingen vallen buiten deze kopie.
