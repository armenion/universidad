# Procesamiento y Archivo de Apuntes y Materiales (Samsung Notes / Drive → Obsidian)

Cuando el usuario pida organizar o procesar apuntes y materiales (PDFs, imágenes, libros, presentaciones o exportaciones de **Samsung Notes**) en cualquier chat de este proyecto:

1. **Leer la bandeja de entrada en Google Drive:**
   - Busca la carpeta `Bandeja-Samsung-Notes` (`ID: 1yO0YKh1LTIddUMbMVw_xA6XMX181_7Gv`) con `gdrive readonly ls 1yO0YKh1LTIddUMbMVw_xA6XMX181_7Gv --json`.
   - Si hay archivos cuyo curso/materia o tipo no es evidente por el nombre, pregunta brevemente al usuario antes de archivarlos.

2. **Descargar y organizar localmente en Obsidian (`/home/jairomendez/Documentos/Universidad/`):**
   - Guarda el archivo original en `adjuntos/` (para libros, presentaciones, imágenes y PDFs de clase) o `practicas-y-tareas/` (para guías y tareas) dentro de la carpeta de la materia correspondiente (`01-Agricola-Horticultura-S5/...` o `02-Educacion-Fisica-Matematica-S8/...`).
   - Resume y estructura los apuntes o puntos clave del material en `apuntes.md` (o en un `.md` temático) usando encabezados claros, recuadros (`> [!IMPORTANT]`, `> [!TIP]`), fórmulas en LaTeX (`$...$` / `$$...$$`), incrustando el archivo original con `![[archivo]]` y agregando **enlaces internos `[[...]]`** hacia otros temas o materias relacionadas para el grafo de Obsidian.
   - Si el material incluye tareas, entregas o fechas de examen, agrégalos a `_sistema/data.json` y, si corresponde, a Google Calendar.

3. **Mover lo ya procesado en Google Drive (Inbox Zero):**
   - **Nunca dejes archivos ya procesados en `Bandeja-Samsung-Notes`**.
   - Muévelos con `gdrive mutate mv <FILE_ID> --to <DEST_FOLDER_ID>` dentro de una estructura archivada en Drive separada por **carrera y curso**:
     - `Universidad-Archivo`
       - `01-Agricola-Horticultura-S5` → `<Nombre del Curso>`
       - `02-Educacion-Fisica-Matematica-S8` → `<Nombre del Curso>`
   - Si alguna de esas subcarpetas aún no existe en Drive, créala primero con `gdrive mutate mkdir "<Nombre>" --parent <PARENT_ID> --json`.
