# 🏎️ F1 Hub — Telemetry & Race Control

![Astro](https://img.shields.io/badge/Astro-SSR-BC52EE?logo=astro&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-38B2AC?logo=tailwindcss&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.0-3178C6?logo=typescript&logoColor=white)
![Vercel](https://img.shields.io/badge/Deploy-Vercel-000000?logo=vercel&logoColor=white)
![Jolpica F1](https://img.shields.io/badge/API-Jolpica_F1-E10600?logo=formula1&logoColor=white)
![OpenF1](https://img.shields.io/badge/API-OpenF1-0EA5E9)
![F1DB](https://img.shields.io/badge/Data-F1DB-10B981)

Plataforma web informativa y de seguimiento de la **Fórmula 1**, diseñada bajo una estética *Dark Mode* minimalista inspirada en las gráficas de telemetría y control de carrera. Construida con **Astro (SSR)**, **Tailwind CSS** y **TypeScript**, desplegada en **Vercel**.

Integra datos dinámicos de **Jolpica F1 API**, **OpenF1 API** y **F1DB** para centralizar el calendario de la temporada, tablas de campeonatos actualizadas, perfiles visuales de pilotos y escuderías, fichas técnicas de circuitos y detección automática del estado de cada fin de semana de carrera.

> 🌐 **Sitio en vivo:** [F1 Hub](https://www.f1hub.dev/)

---

## 📸 Vista Previa

| Vista Desktop | Vista Mobile |
| :---: | :---: |
| <img width="1332" height="535" alt="image" src="https://github.com/user-attachments/assets/56cfe3ba-6212-40e5-a4e5-377fbbdaec72" /> | <img width="326" height="600" alt="image" src="https://github.com/user-attachments/assets/eeaba9bf-da70-4742-9202-a3fba1b9652c" />

---

## 🔑 Funcionalidades Principales

- **Dashboard de Control de Carrera & Modo Off-Season:** Muestra el próximo Gran Premio con horarios convertidos a hora local, mapa del circuito y especificaciones de pista. Al cerrar la temporada, cambia automáticamente a una vista de fin de año con los campeones vigentes y un contador regresivo hacia la próxima temporada.
- **Indicador de Estado Dinámico (`Status`):** Badge en la barra de navegación que evalúa el calendario oficial para reflejar en tiempo real la instancia del campeonato (`RACE DAY` / `NEXT GP`).
- **Campeonatos de Pilotos y Constructores:** Tablas actualizadas fecha a fecha con puntos, victorias e identidad cromática oficial de cada escudería.
- **Perfiles de Pilotos y Equipos:** Fichas detalladas con composiciones fotográficas personalizadas, estadísticas de temporada y navegación ágil entre perfiles con paginador dedicado para dispositivos móviles.
- **Circuitos y Calendario Completo:** Recorrido dinámico por las fechas y trazados de la temporada vigente, diferenciando circuitos activos y datos técnicos clave sincronizados desde **F1DB**.

---

## 📡 Fuentes de Datos

La aplicación combina dos APIs abiertas y un dataset estructurado para cubrir tanto la información en vivo del campeonato como la telemetría histórica de cada trazado sin depender de una base de datos propia:

| Fuente | Rol en la plataforma |
| :--- | :--- |
| **Jolpica F1 API** | Calendario oficial, sesiones, resultados históricos y tablas de posiciones de pilotos y constructores. |
| **OpenF1 API** | Datos complementarios de pilotos, equipos y contexto de sesiones en pista. |
| **F1DB** | Dataset abierto utilizado para sincronizar dinámicamente las fichas técnicas de los circuitos (longitud, vueltas, curvas, récords de vuelta y metadatos de pista), eliminando la necesidad de hardcodear datos. |

---

## ⚡ Decisiones Técnicas y Rendimiento

- **Renderizado bajo demanda (SSR en Vercel):** Se migró de generación estática a SSR con `@astrojs/vercel` para evitar límites de tasa (*HTTP 429*) durante el build y asegurar datos siempre frescos tras cada sesión sin depender de reconstrucciones manuales.
- **Sincronización dinámica de circuitos con F1DB:** Se implementó un script de sincronización dedicado que procesa los datos de **F1DB** en un JSON estructurado local, evitando información hardcodeada en el código fuente y garantizando lecturas instantáneas sin sobrecargar APIs externas en cada consulta.
- **Optimización de activos gráficos:** Procesamiento y compresión de imágenes de pilotos y escuderías en formato **WebP** mediante **Sharp**, reduciendo drásticamente el peso inicial y mejorando los tiempos de carga.
- **Arquitectura ligera sin frameworks pesados en cliente:** Construido con componentes nativos de Astro y TypeScript estricto, hidratando únicamente la lógica indispensable en el navegador (contadores y navegación interactiva).
- **Diseño Responsive & Mobile-First:** Navegación adaptativa, controles táctiles y grillas flexibles pensadas para consultar horarios y posiciones cómodamente desde el celular.

---

## ⚠️ Aviso Legal

**F1 Hub** es un proyecto personal e independiente desarrollado con fines demostrativos y de portfolio. No está afiliado, patrocinado ni respaldado por Formula 1, la FIA ni ninguna de sus escuderías. Todas las marcas, nombres y referencias pertenecen a sus respectivos propietarios.
