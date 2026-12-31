# Game Royale

Glücksrad für den Spieleabend im Casino-Royale-Look – mit Live-Modus für mehrere Handys,
TV-Ansicht und gemeinsamer Bestenliste. Läuft als **Cloudflare Worker** mit Durable Object
(funktioniert im kostenlosen Workers-Plan).

## Aufbau

```
public/            Die Web-App (wird als statische Dateien ausgeliefert)
  index.html       Oberfläche und Design
  app.js           Spiellogik, Rad, Live-Modus, Anzeige, Minispiele, Bestenliste
  data.js          Ereigniskarten, Items, Minispiele, Kategorien, Schätzfragen
  sw.js            Offline-Unterstützung
  vendor/qrcode.js QR-Code-Generator (MIT-Lizenz, Kazuhiko Arase)
src/worker.js      Live-Server: Gruppen, Sync per WebSocket, Bestenliste
wrangler.jsonc     Cloudflare-Konfiguration
```

## Auf Cloudflare bringen (über GitHub)

1. Auf GitHub ein neues Repository anlegen, z. B. `game-royale`.
2. Alle Dateien aus diesem Ordner hochladen („Add file → Upload files“, Ordner mit hineinziehen).
   `node_modules` und `.wrangler` nicht mit hochladen.
3. Im Cloudflare-Dashboard: **Workers & Pages → Erstellen → Repository importieren**
   (wichtig: als **Worker**, nicht als Pages-Projekt – nur Worker unterstützen den Live-Server).
4. Repository auswählen. Build-Befehl leer lassen, Deploy-Befehl: `npx wrangler deploy`.
5. Speichern und bereitstellen. Danach läuft die App unter `https://game-royale.<dein-konto>.workers.dev`.

Jede Änderung, die du auf GitHub hochlädst, wird automatisch neu bereitgestellt.

## Live-Modus

- Auf der Startseite **Live mit Gruppe → Neue Gruppe erstellen**. Den Code immer wieder benutzen –
  daran hängt eure Bestenliste.
- Freunde scannen den QR-Code. Jeder wählt „Wer bist du?“ und dreht, wenn er dran ist, auf dem eigenen Handy.
- Fernseher: im TV-Browser `https://…/?g=CODE&tv` öffnen und „Bildschirm starten“ drücken.
  Ist ein Fernseher verbunden, kommt der Ton nur aus dem Fernseher.

## Party-Modus

- **Klassisch** = nur Rad und Joker. **Party** = Glück-/Pechfelder mit Ereigniskarten, Minispiele,
  Items, Bonus-Sterne und Finale Wendung. Alles Weitere unter „Erweitert“ in der Vorbereitung.
- Karten und Fragen stehen in `public/data.js` – dort lassen sich neue Karten, Aufzähl-Kategorien
  und Schätzfragen einfach ergänzen.
- Anzeigegerät: unter ⚙ Einstellungen „Anzeige (Fernseher)“ oder „Anzeige mit Touch (Tablet)“ wählen.

## Lokal testen

```
npm install
npx wrangler dev
```
Dann http://localhost:8787 öffnen.
