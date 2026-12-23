#if canImport(FoundationModels)
import FoundationModels
#endif
import Foundation

@_cdecl("vibegrid_local_model_available")
public func localModelAvailable() -> Bool {
    #if canImport(FoundationModels)
    if #available(macOS 26, *) { return SystemLanguageModel.default.isAvailable }
    #endif
    return false
}

@_cdecl("vibegrid_enhance_local")
public func enhanceLocal(_ input: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
    #if canImport(FoundationModels)
    if #available(macOS 26, *), localModelAvailable() {
        let prompt = String(cString: input)
        let result = DispatchSemaphore(value: 0)
        var text: String?
        let task = Task.detached {
            defer { result.signal() }
            let session = LanguageModelSession(instructions: """
                You edit prompts. Rewrite the draft as a concise, actionable request in the same language.
                Keep the intent, constraints, code, paths and names. Do not answer the request or invent details.
                Return only the rewritten prompt.
                """)
            text = try? await session.respond(to: prompt).content
        }
        guard result.wait(timeout: .now() + 30) == .success else {
            task.cancel()
            return nil
        }
        return text.flatMap { strdup($0) }
    }
    #endif
    return nil
}
