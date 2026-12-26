import Foundation

enum APIClientError: LocalizedError {
    case invalidURL
    case http(Int, String)
    case decoding

    var errorDescription: String? {
        switch self {
        case .invalidURL: return "Invalid server URL"
        case .http(_, let message): return message
        case .decoding: return "Could not read the server response"
        }
    }
}

final class APIClient {
    var baseURL: URL
    private let session: URLSession

    init(baseURL: URL) {
        self.baseURL = baseURL
        let config = URLSessionConfiguration.default
        config.httpCookieStorage = HTTPCookieStorage.shared
        config.httpCookieAcceptPolicy = .always
        config.httpShouldSetCookies = true
        self.session = URLSession(configuration: config)
    }

    func url(_ path: String) throws -> URL {
        guard let url = URL(string: path, relativeTo: baseURL)?.absoluteURL else {
            throw APIClientError.invalidURL
        }
        return url
    }

    func get<T: Decodable>(_ path: String) async throws -> T {
        try await send(path, method: "GET")
    }

    func send<T: Decodable>(_ path: String, method: String, body: Data? = nil, contentType: String = "application/json") async throws -> T {
        var request = URLRequest(url: try url(path))
        request.httpMethod = method
        if let body {
            request.httpBody = body
            request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if !(200..<300).contains(status) {
            let message = (try? JSONDecoder().decode(APIErrorBody.self, from: data).error) ?? "Request failed (\(status))"
            throw APIClientError.http(status, message)
        }
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw APIClientError.decoding
        }
    }

    func sendJSON<T: Decodable, B: Encodable>(_ path: String, method: String, body: B) async throws -> T {
        try await send(path, method: method, body: try JSONEncoder().encode(body))
    }

    func sendEmpty(_ path: String, method: String, json: String = "{}") async throws {
        struct Ok: Decodable { var ok: Bool? }
        let _: Ok = try await send(path, method: method, body: Data(json.utf8))
    }

    func uploadAttachment(form: MultipartForm) async throws -> String {
        struct Created: Decodable { var id: String }
        let created: Created = try await send(
            "/api/attachments",
            method: "POST",
            body: form.data,
            contentType: "multipart/form-data; boundary=\(form.boundary)"
        )
        return created.id
    }

    func clearCookies() {
        guard let cookies = HTTPCookieStorage.shared.cookies(for: baseURL) else { return }
        cookies.forEach { HTTPCookieStorage.shared.deleteCookie($0) }
    }
}

struct MultipartForm {
    let boundary = "d1notes-\(UUID().uuidString)"
    private var parts = Data()

    mutating func addField(_ name: String, _ value: String) {
        parts.append("--\(boundary)\r\n".data(using: .utf8)!)
        parts.append("Content-Disposition: form-data; name=\"\(name)\"\r\n\r\n".data(using: .utf8)!)
        parts.append("\(value)\r\n".data(using: .utf8)!)
    }

    mutating func addFile(_ name: String, filename: String, contentType: String, data: Data) {
        parts.append("--\(boundary)\r\n".data(using: .utf8)!)
        parts.append("Content-Disposition: form-data; name=\"\(name)\"; filename=\"\(filename)\"\r\n".data(using: .utf8)!)
        parts.append("Content-Type: \(contentType)\r\n\r\n".data(using: .utf8)!)
        parts.append(data)
        parts.append("\r\n".data(using: .utf8)!)
    }

    var data: Data {
        var out = parts
        out.append("--\(boundary)--\r\n".data(using: .utf8)!)
        return out
    }
}
