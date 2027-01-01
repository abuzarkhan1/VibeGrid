import { memo, useState } from "react"
import Animated from "react-native-reanimated"
import type { Pending, Session } from "../../api/generated/contract"
import { rise, useLook } from "../../ui"
import { SessionRow } from "./SessionRow"
import { SwipeRow } from "./SwipeRow"

export type RowHandlers = {
  open(session: Session): void
  archive(session: Session): void
  menu(session: Session): void
}

type Props = {
  session: Session
  request?: Pending
  project?: string
  unread: boolean
  slim?: boolean
  swipes: boolean
  index: number
  arriving: () => boolean
  handlers: RowHandlers
}

function sameRow({ index: _one, ...one }: Props, { index: _two, ...two }: Props) {
  return (Object.keys({ ...one, ...two }) as (keyof typeof one)[]).every(name => one[name] === two[name])
}

export const HomeRow = memo(function HomeRow({
  session,
  request,
  project,
  unread,
  slim,
  swipes,
  index,
  arriving,
  handlers,
}: Props) {
  const { reduced } = useLook()
  const [entering] = useState(() => (arriving() ? rise(reduced, index) : undefined))
  return (
    <Animated.View entering={entering}>
      <SwipeRow enabled={swipes} onArchive={() => handlers.archive(session)}>
        <SessionRow
          session={session}
          request={request}
          project={project}
          unread={unread}
          slim={slim}
          onPress={() => handlers.open(session)}
          onLongPress={() => handlers.menu(session)}
          testID={request ? `Home.pending.${request.id}` : `Home.session.${session.id}`}
        />
      </SwipeRow>
    </Animated.View>
  )
},
sameRow)
