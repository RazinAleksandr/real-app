// AJournal: the shelves, a note, recordings (ios/Real/JournalView.swift and the files next to it). Stage 4.
package local.real.phone

import androidx.compose.runtime.Composable

@Composable
fun JournalScreen(go: (Route) -> Unit) = Empty(Icons.journal, "AJournal", "Coming soon.")

@Composable
fun NoteScreen(id: String, go: (Route) -> Unit, back: () -> Unit) = Empty(Icons.journal, "Note", "Coming soon.")
