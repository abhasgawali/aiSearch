import express, { type Response } from "express";
import { z } from "zod";
import { tavily } from "@tavily/core"
import { SYSTEM_PROMPT } from "./prompt.ts"
import { prisma } from "./db.ts";
import { authMiddleware } from "./middlewares/authMiddleware.ts";
import { quotaMiddleware } from "./middlewares/quotaMiddleware.ts";
import { streamChat, completeText, FreeAIError, type ChatMessage } from "./llm.ts";
import cors from "cors"
import { PaginationSchema, AskSchema, FollowUpSchema, UpdateConversationSchema } from "./validation.ts"

const slugify = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

const app = express();
const allowedOrigins = (process.env.APP_ORIGIN || "http://localhost:5173,http://localhost:5174")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const client = tavily({ apiKey: process.env.TAVILY_API_KEY});

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error("Origin not allowed by CORS"));
  },
}));
app.use(express.json({ limit: "32kb" }));

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

//signup and signin is managed by supabase auth


app.get( "/conversations" , authMiddleware , async ( req , res )=>{
    try {
        const { success, data, error } = PaginationSchema.safeParse(req.query);
        if (!success) {
            return res.status(400).send({ error: error.issues });
        }

        const userId = res.locals.user.id;
        const conversations = await prisma.conversation.findMany({
            where : { userId : userId},
            take: data.limit,
            skip: data.offset,
        });
        res.send({
            conversations
        });
    } catch (e) {
        res.status(500).send({ error: "Internal server error" });
    }
} )
app.get( "/conversation/:conversationId" , authMiddleware , async ( req , res) => {
    try {
        const validation = z.string().uuid().safeParse(req.params.conversationId);
        if (!validation.success) {
            return res.status(400).send({ error: "Invalid conversation ID" });
        }
        const conversationId = validation.data;

        const userId = res.locals.user.id;
        const conversation = await prisma.conversation.findUnique({
            where: { id: conversationId },
            include: {
                messages: {
                    orderBy: { createdAt: 'asc' }
                }
            }
        });

        if (!conversation) {
            return res.status(404).send({ error: "Conversation not found" });
        }

        if (conversation.userId !== userId) {
            return res.status(403).send({ error: "Unauthorized access to conversation" });
        }

        res.send(conversation);
    } catch (e) {
        res.status(500).send({ error: "Internal server error" });
    }
})
interface WebSearchResult {
    title: string;
    url: string;
    content?: string;
}

interface AIStreamResult {
    ok: boolean;
    content: string;
}

function compactSearchResults(results: WebSearchResult[]) {
    return results.slice(0, 5).map((result) => ({
        title: result.title,
        url: result.url,
        content: typeof result.content === "string" ? result.content.slice(0, 2000) : undefined,
    }));
}

function buildUserContent(query: string, results: WebSearchResult[], searchAttempted: boolean) {
    const searchContext = results.length > 0
        ? `SEARCH_RESULTS (live web search):\n${JSON.stringify(compactSearchResults(results))}`
        : searchAttempted
            ? "SEARCH_RESULTS: NONE. A live web search was attempted but returned no usable results."
            : "SEARCH_RESULTS: NONE. No live web search was performed for this turn. Answer from the conversation history and general knowledge only.";

    return `USER_QUERY: ${query}\n${searchContext}`;
}

function sendAiError(res: Response, error: unknown) {
    if (res.writableEnded) return;

    if (res.headersSent) {
        res.write("\n\n> The response was interrupted. Please try again.");
        res.end();
        return;
    }

    const status = error instanceof FreeAIError ? error.status : 500;
    const retryAfter = error instanceof FreeAIError ? error.retryAfter : undefined;

    if (status === 429) {
        if (retryAfter) res.setHeader("Retry-After", String(retryAfter));
        res.status(429).json({ error: "AI rate limit reached. Please retry shortly." });
        return;
    }

    console.error("FreeAI request failed:", {
        status,
        code: error instanceof FreeAIError ? error.code : undefined,
        message: error instanceof Error ? error.message : String(error),
        requestId: error instanceof FreeAIError ? error.requestId : undefined,
    });
    res.status(503).json({ error: "AI service is temporarily unavailable." });
}

async function streamAnswer(
    res: Response,
    messages: ChatMessage[],
    signal?: AbortSignal
): Promise<AIStreamResult> {
    let fullAiResponse = "";
    let started = false;

    try {
        for await (const delta of streamChat(messages, { maxTokens: 2000, temperature: 0.25, reasoningEffort: "none", signal })) {
            if (!started) {
                res.setHeader("Content-Type", "text/plain; charset=utf-8");
                res.setHeader("Cache-Control", "no-cache, no-transform");
                res.setHeader("X-Accel-Buffering", "no");
                started = true;
            }
            fullAiResponse += delta;
            res.write(delta);
        }

        if (!started) {
            res.status(502).json({ error: "AI returned an empty response." });
            return { ok: false, content: fullAiResponse };
        }

        return { ok: true, content: fullAiResponse };
    } catch (error) {
        sendAiError(res, error);
        return { ok: false, content: fullAiResponse };
    }
}

function extractJson(text: string) {
    try {
        return JSON.parse(text);
    } catch {
        const match = text.match(/\{[\s\S]*\}/);
        if (match) {
            try {
                return JSON.parse(match[0]);
            } catch {}
        }
        return null;
    }
}

app.post( "/ask" , authMiddleware , quotaMiddleware , async ( req , res )=>{
    try {
        const { success, data, error } = AskSchema.safeParse(req.body);
        if (!success) {
            return res.status(400).send({ error: error.issues });
        }

        const userQuery = data.query.trim();
        const userId = res.locals.user.id;

        let webSearchResult: WebSearchResult[] = [];
        try {
            const webSearchResponse = await client.search(userQuery, {
                searchDepth: "basic"
            });
            webSearchResult = (webSearchResponse.results ?? []).map((result) => ({
                title: result.title,
                url: result.url,
                content: result.content,
            }));
        } catch (searchError) {
            console.error("Initial search error:", searchError);
            return res.status(502).send({ error: "Web search is temporarily unavailable. Please try again." });
        }

        const controller = new AbortController();
        res.on("close", () => {
            if (!res.writableEnded) controller.abort();
        });

        const answer = await streamAnswer(res, [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: buildUserContent(userQuery, webSearchResult, true) },
        ], controller.signal);

        if (!answer.ok) return;

        if (webSearchResult.length > 0) {
            res.write("\n------SOURCES------\n");
            res.write(JSON.stringify(webSearchResult.map(result => ({
                title: result.title,
                url: result.url
            }))));
        }

        try {
            const newConversation = await prisma.conversation.create({
                data: {
                    userId,
                    title: userQuery,
                    slug: slugify(userQuery),
                    sources: webSearchResult.map(result => result.url),
                    messages: {
                        create: [
                            { role: 'User', content: userQuery },
                            { role: 'Assistant', content: answer.content }
                        ]
                    }
                }
            });

            res.write(`\n------ID------\n${newConversation.id}`);
        } catch (dbError) {
            console.error("Could not persist conversation:", dbError);
        }

        res.end();
    } catch (e) {
        console.error(e);
        if (!res.headersSent) {
            res.status(500).send({ error: "Internal server error" });
        } else if (!res.writableEnded) {
            res.end();
        }
    }
} )

interface SearchIntentResult {
    needsSearch: boolean;
    searchQuery: string;
}

async function analyzeSearchIntent(
    userQuery: string,
    history: ChatMessage[],
    previousSources: string[] = []
): Promise<SearchIntentResult> {
    const trimmed = userQuery.trim().toLowerCase();

    // 1. Fast heuristics: conversational acknowledgments
    if (/^(thanks|thank you|ok|okay|got it|cool|great|awesome|yes|no|sure|perfect|understood)[.!]?$/i.test(trimmed)) {
        return { needsSearch: false, searchQuery: '' };
    }

    // 2. Fast heuristics: purely internal transformations / formatting / summaries without temporal keywords
    if (
        /^(format|convert|translate|rephrase|rewrite|summarize|shorten|make a table of this|turn this into|export as|explain what you mean by)\b/i.test(trimmed) &&
        !/(latest|current|recent|new|news|2025|2026|today|price|grant|funding|website|url|release|update)/i.test(trimmed)
    ) {
        return { needsSearch: false, searchQuery: '' };
    }

    // 3. LLM planner: decide whether this follow-up needs fresh external data.
    try {
        const recentHistory = history
            .slice(-6)
            .map(m => `${m.role.toUpperCase()}: ${m.content.slice(0, 600)}`)
            .join('\n') || '(no previous messages)';

        const sourceList = previousSources.length > 0
            ? previousSources.slice(-8).map((url, index) => `${index + 1}. ${url}`).join('\n')
            : '(none yet)';

        const intentPrompt = `You are a strict search planner for an AI research assistant.
Decide whether the latest follow-up needs a new live web search, using the conversation context.

Conversation:
${recentHistory}

Sources already used:
${sourceList}

Latest follow-up: "${userQuery}"

Rules:
- Set "needsSearch": false for chit-chat, acknowledgments, formatting, translating, summarizing, rewriting, calculating, explaining your previous answer, or anything fully answerable from the conversation.
- Set "needsSearch": false when the user is asking about information already present in the conversation or sources.
- Set "needsSearch": true for new external facts, current or time-sensitive information, news, prices, deadlines, links, new entities, or details that are not in the conversation.
- Set "needsSearch": true when the user asks to find more sources, verify a claim, or compare against outside information.
- Do not search just because the user says "what about", "and", or "compare" if the needed information is already in context.
- When true, write a standalone "searchQuery" that resolves pronouns and includes the actual entity names (max 20 words). When false, use an empty string.

Output only valid JSON, with no commentary:
{"needsSearch": true, "searchQuery": "standalone search query"} or {"needsSearch": false, "searchQuery": ""}`;

        const classification = await completeText([
            { role: "system", content: "You output only valid JSON. Never add markdown fences or explanation." },
            { role: "user", content: intentPrompt },
        ], { maxTokens: 400, temperature: 0, reasoningEffort: "none" });

        const parsed = extractJson(classification);
        if (parsed && typeof parsed.needsSearch === 'boolean') {
            return {
                needsSearch: parsed.needsSearch,
                searchQuery: parsed.needsSearch ? (parsed.searchQuery?.trim() || userQuery) : '',
            };
        }
        return { needsSearch: true, searchQuery: userQuery };
    } catch (err) {
        console.warn("Search intent analysis fallback (defaulting to search):", err);
        return { needsSearch: true, searchQuery: userQuery };
    }
}

app.post( "/ask/follow_up" , authMiddleware , quotaMiddleware , async ( req , res )=>{
    try {
        const { success, data, error } = FollowUpSchema.safeParse(req.body);
        if (!success) {
            return res.status(400).send({ error: error.issues });
        }

        const { conversationId } = data;
        const userQuery = data.query.trim();
        const userId = res.locals.user.id;

        const conversation = await prisma.conversation.findUnique({
            where: { id: conversationId },
            include: { messages: { orderBy: { createdAt: 'asc' } } }
        });

        if (!conversation) {
            return res.status(404).send({ error: "Conversation not found" });
        }

        if (conversation.userId !== userId) {
            return res.status(403).send({ error: "Unauthorized access to conversation" });
        }

        // Map conversation history for the model.
        const history: ChatMessage[] = conversation.messages.map(m => ({
            role: m.role === 'User' ? 'user' : 'assistant',
            content: m.content
        }));

        // Follow-ups should not always search. The planner keeps transformations,
        // summaries, and context-only questions on the fast path.
        const { needsSearch, searchQuery } = await analyzeSearchIntent(
            userQuery,
            history,
            conversation.sources ?? []
        );

        let webSearchResult: WebSearchResult[] = [];
        if (needsSearch) {
            try {
                const targetQuery = searchQuery || userQuery;
                const webSearchResponse = await client.search(targetQuery, {
                    searchDepth: "basic"
                });
                webSearchResult = (webSearchResponse.results ?? []).map((result) => ({
                    title: result.title,
                    url: result.url,
                    content: result.content,
                }));
            } catch (searchError) {
                console.error("Follow-up search error (proceeding with history):", searchError);
            }
        }

        const controller = new AbortController();
        res.on("close", () => {
            if (!res.writableEnded) controller.abort();
        });

        const answer = await streamAnswer(res, [
            { role: "system", content: SYSTEM_PROMPT },
            ...history,
            { role: "user", content: buildUserContent(userQuery, webSearchResult, needsSearch) },
        ], controller.signal);

        if (!answer.ok) return;

        if (webSearchResult.length > 0) {
            res.write("\n------SOURCES------\n");
            res.write(JSON.stringify(webSearchResult.map(result => ({
                title: result.title,
                url: result.url
            }))));
        }

        try {
            await prisma.message.createMany({
                data: [
                    { role: 'User', content: userQuery, conversationId },
                    { role: 'Assistant', content: answer.content, conversationId }
                ]
            });

            if (webSearchResult.length > 0) {
                const newSourceUrls = webSearchResult.map(r => r.url);
                const existingSources = conversation.sources ?? [];
                const mergedSources = Array.from(new Set([...existingSources, ...newSourceUrls]));

                if (mergedSources.length > existingSources.length) {
                    await prisma.conversation.update({
                        where: { id: conversationId },
                        data: { sources: mergedSources }
                    });
                }
            }
        } catch (dbError) {
            console.error("Could not persist follow-up:", dbError);
        }

        res.end();
    } catch (e) {
        console.error(e);
        if (!res.headersSent) {
            res.status(500).send({ error: "Internal server error" });
        } else if (!res.writableEnded) {
            res.end();
        }
    }
} )


app.delete( "/conversation/:conversationId" , authMiddleware , async ( req , res )=>{
    try {
        const validation = z.string().uuid().safeParse(req.params.conversationId);
        if (!validation.success) {
            return res.status(400).send({ error: "Invalid conversation ID" });
        }
        const conversationId = validation.data;

        const userId = res.locals.user.id;
        const conversation = await prisma.conversation.findUnique({
            where: { id: conversationId }
        });

        if (!conversation) {
            return res.status(404).send({ error: "Conversation not found" });
        }

        if (conversation.userId !== userId) {
            return res.status(403).send({ error: "Unauthorized access to conversation" });
        }

        await prisma.message.deleteMany({
            where: { conversationId }
        });
        await prisma.conversation.delete({
            where: { id: conversationId }
        });

        res.send({ success: true, message: "Conversation deleted successfully" });
    } catch (e) {
        console.error(e);
        res.status(500).send({ error: "Internal server error" });
    }
} )

app.patch( "/conversation/:conversationId" , authMiddleware , async ( req , res )=>{
    try {
        const validation = z.string().uuid().safeParse(req.params.conversationId);
        if (!validation.success) {
            return res.status(400).send({ error: "Invalid conversation ID" });
        }
        const conversationId = validation.data;

        const { success, data, error } = UpdateConversationSchema.safeParse(req.body);
        if (!success) {
            return res.status(400).send({ error: error.issues });
        }

        const userId = res.locals.user.id;
        const conversation = await prisma.conversation.findUnique({
            where: { id: conversationId }
        });

        if (!conversation) {
            return res.status(404).send({ error: "Conversation not found" });
        }

        if (conversation.userId !== userId) {
            return res.status(403).send({ error: "Unauthorized access to conversation" });
        }

        const updatedConversation = await prisma.conversation.update({
            where: { id: conversationId },
            data: {
                title: data.title,
                slug: slugify(data.title)
            }
        });

        res.send(updatedConversation);
    } catch (e) {
        console.error(e);
        res.status(500).send({ error: "Internal server error" });
    }
} )

const port = Number(process.env.PORT) || 3000;
app.listen(port, "0.0.0.0", () => {
    console.log(`aiSearch backend listening on port ${port}`);
});
