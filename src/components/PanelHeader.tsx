import type { ReactNode } from "react";

interface PanelHeaderProps {
  index: string;
  title: string;
  icon?: ReactNode;
  right?: ReactNode;
}

export function PanelHeader({ index, title, icon, right }: PanelHeaderProps) {
  return (
    <div className="panel-head">
      <div className="panel-title">
        <span className="panel-index">{index}</span>
        {icon}
        <h2>{title}</h2>
      </div>
      {right ? <div className="panel-head-right">{right}</div> : null}
    </div>
  );
}
