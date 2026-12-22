# GURPS&reg; 3e Lite Character Builder

> **AI Collaboration Notice:** This project was developed with AI assistance (Gemini, OpenCode). If you prefer repositories without AI-assisted code, documentation, or planning, this project will not meet your preferences or expectations.

A lightweight, data-driven character builder for **GURPS Third Edition (Lite)**, built with vanilla HTML, CSS, and JavaScript. It is designed to keep rules data cleanly separated from application logic, avoid heavy frontend dependencies, and make game data easy to inspect, swap, or strip.

## Disclaimer

The material presented here is my original creation, intended for use with the <a href="http://www.sjgames.com/gurps/"><b><i>GURPS</i></b></a> system from <a href="http://www.sjgames.com/">Steve Jackson Games</a>. This material is not official and is not endorsed by Steve Jackson Games.

## Notice

<a href="http://www.sjgames.com/gurps/"><b><i>GURPS</i></b></a> is a registered trademark of Steve Jackson Games. All rights are reserved by SJ Games. This material is used here in accordance with the SJ Games <a href="http://www.sjgames.com/general/online_policy.html">online policy</a>.

### Exception

As per published policy, this character generator does not honour the "Rather than publish a long and incomprehensible set of rules, we now just say, please, No." condition.

> Create a character generator or other game aid?
> 
> Only for yourself. You may not release it into the wild. Twenty years ago we allowed this kind of thing. The lines between "computers" and other devices have blurred. So have the lines between "app" and "program" and between "game aid" and "game." Rather than publish a long and incomprehensible set of rules, we now just say, please, No. 

If you find this is unacceptable, please find a list of approved applications here:

[Computer Aids For Our Games : GURPS Third Edition Utilities : Character Design](https://www.sjgames.com/gurps/utilities/#gurps)

These utilities are from the "twenty years ago" era.

You could also attempt to find a legitimate copy of the out-of-print [GURPS Character Builder](https://www.sjgames.com/gurps/characterbuilder/) (Stock number 30-5401).

## Goals & Design Notes

- **Rules Scope:** Anchored to the June 2003 edition of *GURPS Lite* (and quick-reference tables), covering attributes, derived stats, advantages, disadvantages, quirks, skills, optional spells, and equipment.
- **Strippable Data Layer:** All tables and trait definitions live under `data/` as JSON so the rules engine stays decoupled from copyrighted text/tables.
- **Modernized 3e Styling:** Aims for the utilitarian clarity of 3rd Edition without heavy black sheet borders, pairing a clean desktop layout with a `@media print` stylesheet.
- **Local-First Persistence:** Built around `localStorage` auto-save, JSON import/export, and print-to-PDF output.

## Screenshots

### Character Sheet

![Character Sheet](support/screenshot-character-sheet.png)

### Character Editor

![Character Editor](support/screenshot-character-editor.png)

## Project Layout

```text
gurps3e-lite-builder/
├── index.html
├── styles.css
├── app.js
├── LICENSE.md
├── README.md
└── data/
    ├── advantages.json
    ├── attributes.json
    ├── disadvantages.json
    ├── equipment.json
    ├── identity.json
    └──  skills.json
```

## Attribution & Legal Notice

This is a personal, non-commercial fan utility.

- GURPS is a registered trademark of Steve Jackson Games Incorporated.
- GURPS Lite rules and abridged text are copyright Steve Jackson Games Incorporated (with GURPS Lite abridged rules credited to Sean Punch).
- Official reference (not included in this repo): [GURPS Lite (3e) PDF](https://www.sjgames.com/gurps/lite/3e/gurpslite.pdf).
- [GURPS Basic Set, Third Edition, Revised](https://www.amazon.ca/GURPS-Basic-Set-Third-Revised/dp/1556348266) available as "print on demand" from Amazon
- This project is not affiliated with, sponsored by, or endorsed by Steve Jackson Games.
- See LICENSE.md for additional project notes.