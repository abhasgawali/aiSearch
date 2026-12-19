import { useEffect, useState } from "react";
import { api } from "../api/config";

interface Conversation {
  id: string;
  title: string;
  slug: string;
  createdAt: string;
}

export default function History({
  activeId,
  onSelect
}: {
  activeId?: string,
  onSelect: (id: string) => void
}) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchHistory() {
      try {
        setLoading(true);
        const response = await api.get("/conversations");
        setConversations(response.data.conversations || []);
      } catch (error) {
        console.error("Failed to fetch history:", error);
      } finally {
        setLoading(false);
      }
    }
    fetchHistory();
  }, []);

  return (
    <div className="flex flex-col gap-0.5 font-mono">
      {loading ? (
        <div className="px-2 py-1.5 text-[11px] text-zinc-600">
          Loading…
        </div>
      ) : conversations.length === 0 ? (
        <div className="px-2 py-1.5 text-[11px] text-zinc-600">
          No searches yet
        </div>
      ) : (
        conversations.map((conv) => (
          <button
            key={conv.id}
            onClick={() => onSelect(conv.id)}
            title={conv.title}
            className={[
              'w-full truncate rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer',
              activeId === conv.id
                ? 'bg-white/[0.06] text-zinc-100'
                : 'text-zinc-500 hover:bg-white/[0.03] hover:text-zinc-300',
            ].join(' ')}
          >
            {conv.title || 'Untitled search'}
          </button>
        ))
      )}
    </div>
  );
}
