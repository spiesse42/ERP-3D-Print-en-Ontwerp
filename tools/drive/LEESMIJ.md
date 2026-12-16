# Klantenmappen op Google Drive — eenmalig instellen

Het ERP zoekt voor elke klant een map in **klanten** (Google Drive → Andere computers → 3D plezier → klanten) en maakt ze aan als ze nog niet bestaat. Op de klantenfiche (tabblad **Bestanden**) staan de bestanden van die map als klikbare links. Wat je via de Verkenner in de map zet, verschijnt daar zodra Google Drive het gesynchroniseerd heeft.

Het ERP krijgt geen toegang tot je hele Google-account: een klein script in jouw account doet het werk en kan enkel mappen zoeken/aanmaken en bestanden opsommen in **klanten**.

## 1. Script maken
1. Ga naar <https://script.google.com> (aangemeld met het Google-account van je Drive) → **Nieuw project**.
2. Geef het project een naam, bv. `ERP klantenmappen`.
3. Wis de voorbeeldcode en plak de volledige inhoud van `klantenmap.gs` (staat naast dit bestand).
4. Vul bovenaan in:
   - `KLANTEN_MAP_ID`: open de map **klanten** op <https://drive.google.com>; de ID is het stuk na `/folders/` in de adresbalk.
   - `SLEUTEL`: een zelfgekozen lange willekeurige tekst (bv. 30+ letters en cijfers). Deel die met niemand.
5. **Opslaan** (diskette-icoon).

## 2. Testen en toegang geven
1. Kies bovenaan de functie **test** → **Uitvoeren**.
2. Google vraagt toegang ("Google heeft deze app niet geverifieerd"): **Geavanceerd** → **Naar ERP klantenmappen (onveilig)** → **Toestaan**. Het is je eigen script.
3. Onderaan (Uitvoeringslogboek) moet `"ok":true` staan met de naam van de map **klanten** en het aantal mappen.

## 3. Publiceren als web-app
1. **Implementeren** → **Nieuwe implementatie** → tandwiel → **Web-app**.
2. *Uitvoeren als*: **Ik**. *Wie heeft toegang*: **Iedereen**. (Zonder de sleutel kan niemand iets.)
3. **Implementeren** → kopieer de **URL van de web-app** (eindigt op `/exec`).

## 4. In Home Assistant
Instellingen → Add-ons → **ERP 3D Print & Ontwerp** → **Configuratie**:
- `drive_script_url`: de URL van stap 3
- `drive_sleutel`: dezelfde sleutel als in het script

**Opslaan** en de add-on **herstarten**.

## Later het script aanpassen
Na een wijziging aan het script: **Implementeren** → **Implementaties beheren** → potlood → *Versie*: **Nieuwe versie** → **Implementeren**. De URL blijft dezelfde.
