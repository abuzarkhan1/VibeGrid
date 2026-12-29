import Foundation
import FoundationModels

guard SystemLanguageModel.default.isAvailable else { exit(2) }
let edit = CommandLine.arguments.last == "edit"
let session = LanguageModelSession(instructions: edit ? "Respond with a single CSS hex color with six digits." : "Return only the requested HTML fragment. No markdown or explanation.")
let response = session.streamResponse(to: edit ? "Choose one navy background for the Plan card from this palette: #000080, #102040, #16284a. Output only the chosen hex value." : "Create a small plan card. Use exactly one main with one div containing h1 with text Plan and p with text Start here. Add inline styles to the div. No other elements.")
for try await snapshot in response {
    print(String(decoding:try JSONEncoder().encode(snapshot.content),as:UTF8.self))
    fflush(stdout)
}
