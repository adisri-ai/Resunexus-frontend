const API_BASE_URL =
    import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

function authHeaders() {
    const token = localStorage.getItem("access_token");

    return token
        ? {
              Authorization: `Bearer ${token}`,
          }
        : {};
}
export async function login(email, password) {

    const response = await fetch(`${API_BASE_URL}/auth/login`, {

        method: "POST",

        headers: {
            "Content-Type": "application/json",
        },

        body: JSON.stringify({
            email,
            password,
        }),
    });
    if(response.status===401){

        localStorage.removeItem("token");

        window.location.href="/login";

    }
    if (!response.ok) {
        throw new Error("Invalid credentials");
    }

    const data = await response.json();

    localStorage.setItem(
        "access_token",
        data.access_token
    );

    return data;
}
export async function register(email, password) {

    const response = await fetch(`${API_BASE_URL}/auth/register`, {

        method: "POST",

        headers: {
            "Content-Type": "application/json",
        },

        body: JSON.stringify({
            email,
            password,
        }),
    });
    if(response.status===401){

        localStorage.removeItem("token");

        window.location.href="/login";

    }
    if (!response.ok) {
        throw new Error("Registration failed");
    }

    return await response.json();
}
export async function logout() {

    const token = localStorage.getItem("access_token");

    if (token) {

        await fetch(`${API_BASE_URL}/auth/logout`, {

            method: "POST",

            headers: {
                ...authHeaders(),
            },
        });
    }

    localStorage.removeItem("access_token");
}


export async function uploadJD(file) {
    const formData = new FormData();
    formData.append("file", file);

    const response = await fetch(`${API_BASE_URL}/upload_jd`, {
        method: "POST",
        body: formData,
        headers : {
            ...authHeaders(),
        }
    });
    if(response.status===401){

        localStorage.removeItem("token");

        window.location.href="/login";

    }
    if (!response.ok) {
        const text = await response.text();
        throw new Error(text || "Failed to upload JD");
    }

    return await response.json();
}

export async function uploadCV(file) {
    const formData = new FormData();
    formData.append("file", file);

    const response = await fetch(`${API_BASE_URL}/upload_cv`, {
        method: "POST",
        body: formData,
        headers:{
            ...authHeaders(),
        }
    });
    if(response.status===401){

        localStorage.removeItem("token");

        window.location.href="/login";

    }
    if (!response.ok) {
        const text = await response.text();
        let detail = text;
        try { detail = JSON.parse(text).detail || text; } catch { /* plain text */ }
        throw new Error(detail || "Failed to upload CV");
    }

    return await response.json();
}


export async function getStatus() {
    const response = await fetch(`${API_BASE_URL}/status` , {
        headers : {
            ...authHeaders()
        }
    });
    
    if (!response.ok) {
        throw new Error("Unable to fetch processing status");
    }

    return await response.json();
}

export async function getResults() {
    const response = await fetch(`${API_BASE_URL}/results` , {
        headers : {
            ...authHeaders(),
        }
    });
    if(response.status===401){

        localStorage.removeItem("token");

        window.location.href="/login";

    }
    if (!response.ok) {
        throw new Error("Unable to fetch results");
    }

    return await response.json();
}



export async function downloadResults(weights) {

    const query = weights && weights.length
        ? `?weights=${weights.join(",")}`
        : "";

    const response = await fetch(`${API_BASE_URL}/download${query}` , {
        headers : {
            ...authHeaders(),
        }
    });

    if (!response.ok) {
        throw new Error("Unable to download results");
    }

    const blob = await response.blob();

    const url = window.URL.createObjectURL(blob);

    const link = document.createElement("a");

    link.href = url;
    link.download = "Resume_Grading_Report.xlsx";

    document.body.appendChild(link);

    link.click();

    link.remove();

    window.URL.revokeObjectURL(url);
}


// Add a new criterion (index omitted) or change one (index given).
// Only this criterion is re-scored, for all resumes on the leaderboard.
export async function saveCriterion(criterion, index = null) {

    const response = await fetch(`${API_BASE_URL}/criteria`, {

        method: "POST",

        headers: {
            "Content-Type": "application/json",
            ...authHeaders(),
        },

        body: JSON.stringify({ criterion, index }),
    });

    if (response.status === 401) {
        localStorage.removeItem("token");
        window.location.href = "/login";
    }

    if (!response.ok) {
        let detail = "Failed to evaluate criterion";
        try {
            detail = (await response.json()).detail || detail;
        } catch { /* ignore */ }
        throw new Error(detail);
    }

    return await response.json();
}

// Remove a criterion. No LLM involved.
export async function removeCriterion(index) {

    const response = await fetch(`${API_BASE_URL}/criteria/${index}`, {

        method: "DELETE",

        headers: {
            ...authHeaders(),
        },
    });

    if (response.status === 401) {
        localStorage.removeItem("token");
        window.location.href = "/login";
    }

    if (!response.ok) {
        let detail = "Failed to remove criterion";
        try {
            detail = (await response.json()).detail || detail;
        } catch { /* ignore */ }
        throw new Error(detail);
    }

    return await response.json();
}


// ---------------------------------------------------------------------------
// Preview / download of the original files, and the chatbot
// ---------------------------------------------------------------------------

async function authedFetch(path, options = {}) {

    const response = await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        headers: {
            ...(options.headers || {}),
            ...authHeaders(),
        },
    });

    if (response.status === 401) {
        localStorage.removeItem("token");
        window.location.href = "/login";
    }

    return response;
}

// Original file as a Blob, or null when the server no longer has it
// (restart / reset). The caller then falls back to the extracted text.
async function fetchFileBlob(path) {

    const response = await authedFetch(path);

    if (response.status === 404) return null;

    if (!response.ok) throw new Error("Unable to load the file");

    return {
        blob: await response.blob(),
        contentType: response.headers.get("content-type") || "",
    };
}

async function fetchText(path) {

    const response = await authedFetch(path);

    if (!response.ok) throw new Error("Unable to load the text");

    return await response.json();   // { name, text }
}

export const fetchResumeFile = (cvId) => fetchFileBlob(`/resume/${encodeURIComponent(cvId)}/file`);
export const fetchResumeText = (cvId) => fetchText(`/resume/${encodeURIComponent(cvId)}/text`);
export const fetchJdFile = () => fetchFileBlob("/jd/file");
export const fetchJdText = () => fetchText("/jd/text");

export async function sendChat({ message, history, weights }) {

    const response = await authedFetch("/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, history, weights }),
    });

    if (!response.ok) {
        let detail = "The assistant could not answer right now.";
        try {
            detail = (await response.json()).detail || detail;
        } catch { /* keep default */ }
        throw new Error(detail);
    }

    return await response.json();   // { answer, sources: [{id, name, kind}], cached }
}