// AJournal's calls to the computer (SPEC.md, "/api/notes").
package realkit

import kotlinx.serialization.Serializable

/** The note as a file for a chat's message: its path there, and as the message names it (~/…). */
@Serializable data class NoteFile(val noteId: String, val path: String, val chatPath: String, val excerpt: Boolean = false)

class NoteCalls(private val api: RealApi) : NotesApi {
    @Serializable private data class Page(val notes: List<Note> = emptyList())
    @Serializable private data class Plan(val matches: List<String> = emptyList())

    private fun at(id: String, rest: String = "") = "/api/notes/${escape(id)}$rest"
    private fun note(body: ByteArray): Note = RealJson.decodeFromString(body.decodeToString())
    private suspend fun post(path: String, vararg fields: Pair<String, Any?>) = note(api.call("POST", path, json(*fields)))

    suspend fun notes(): List<Note> = RealJson.decodeFromString<Page>(api.call("GET", "/api/notes?limit=5000").decodeToString()).notes

    override suspend fun note(id: String) = note(api.call("GET", at(id)))

    override suspend fun createNote(note: Unsent): Note {
        val source = note.source?.let { s -> mapOf("agentId" to s.agentId, "quote" to s.quote) + listOfNotNull(s.messageId?.let { "messageId" to it }, s.role?.let { "role" to it }) }
        val fields = listOfNotNull(
            "id" to note.id, "title" to note.words.title, "text" to note.words.text, "createdAt" to note.createdAt.toLong(),
            source?.let { "source" to it }, note.remindAt?.let { "remindAt" to it.toLong() },
        ) + note.place?.fields.orEmpty().toList()
        return post("/api/notes", *fields.toTypedArray())
    }

    override suspend fun updateNote(id: String, fields: Map<String, Any?>) = note(api.call("PATCH", at(id), json(*fields.toList().toTypedArray())))
    override suspend fun placeNote(id: String, within: String?) = post(at(id, "/place"), "context" to within?.let { mapOf("within" to it) }.orEmpty())
    override suspend fun remind(id: String, at: Double?) = updateNote(id, mapOf("remindAt" to at?.toLong()))
    override suspend fun addFile(id: String, name: String, data: ByteArray, mime: String, key: String) =
        note(api.raw("POST", at(id, "/files?name=${escape(name)}&key=${escape(key)}"), data, mime))
    override suspend fun deleteFile(id: String, name: String) = note(api.call("DELETE", at(id, "/files/${escape(name)}")))
    override suspend fun deleteNote(id: String) { api.call("DELETE", at(id)) }

    suspend fun file(id: String, name: String): ByteArray = api.call("GET", at(id, "/files/${escape(name)}"))

    // recordings
    suspend fun transcribe(id: String, name: String) = post(at(id, "/voice"), "name" to name)
    suspend fun stopTranscribing(id: String, name: String) = note(api.call("DELETE", at(id, "/voice?name=${escape(name)}")))
    suspend fun keepOne(id: String, name: String) = post(at(id, "/voice"), "name" to name, "keep" to true)
    suspend fun split(id: String, name: String, ideas: List<Note.Idea>) = post(at(id, "/voice"), "name" to name, "entries" to ideas.map {
        mapOf("id" to it.id, "title" to it.title, "topic" to it.topic, "text" to it.text, "files" to it.files, "selectedProjectFiles" to it.selectedProjectFiles.orEmpty())
    })
    suspend fun attachSuggested(id: String, path: String) = post(at(id, "/suggested-files"), "path" to path)

    // Add to Chat
    suspend fun forChat(id: String): NoteFile = RealJson.decodeFromString(api.call("POST", at(id, "/for-chat"), json()).decodeToString())
    /** The chats a note is about. */
    suspend fun matches(id: String): List<String> = RealJson.decodeFromString<Plan>(api.call("GET", at(id, "/work")).decodeToString()).matches
    suspend fun handoff(id: String, agentId: String) = post(at(id, "/work"), "agentId" to agentId)
}
