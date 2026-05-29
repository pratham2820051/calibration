import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { useWebSocket } from '../contexts/WebSocketContext';
import { useAuth } from '../contexts/AuthContext';

interface Alert {
  alert_id: string;
  gauge_id: string;
  type: string;
  message: string;
  severity: 'low' | 'medium' | 'high';
  acknowledged: boolean;
  created_at: string;
}

const Alerts: React.FC = () => {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'active' | 'acknowledged'>('all');
  const { socket } = useWebSocket();
  const { user } = useAuth();

  const canAcknowledge = user?.role === 'admin' || user?.role === 'operator';

  useEffect(() => {
    fetchAlerts();
  }, [filter]);

  useEffect(() => {
    if (socket) {
      socket.on('alert_created', fetchAlerts);
      return () => {
        socket.off('alert_created', fetchAlerts);
      };
    }
  }, [socket]);

  const fetchAlerts = async () => {
    try {
      const response = await axios.get('/api/alerts');
      let data: Alert[] = response.data.data;

      if (filter === 'active') {
        data = data.filter((a) => !a.acknowledged);
      } else if (filter === 'acknowledged') {
        data = data.filter((a) => a.acknowledged);
      }

      setAlerts(data);
    } catch (error) {
      console.error('Failed to fetch alerts:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleAcknowledge = async (alertId: string) => {
    try {
      await axios.put(`/api/alerts/${alertId}/acknowledge`);
      fetchAlerts();
    } catch (error) {
      console.error('Failed to acknowledge alert:', error);
    }
  };

  const handleDelete = async (alertId: string) => {
    try {
      await axios.delete(`/api/alerts/${alertId}`);
      fetchAlerts();
    } catch (error) {
      console.error('Failed to delete alert:', error);
    }
  };

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'high': return 'bg-red-100 text-red-800 border-red-200';
      case 'medium': return 'bg-yellow-100 text-yellow-800 border-yellow-200';
      case 'low': return 'bg-blue-100 text-blue-800 border-blue-200';
      default: return 'bg-gray-100 text-gray-800 border-gray-200';
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-32 w-32 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  return (
    <div className="px-4 py-6 sm:px-0">
      <div className="border-4 border-dashed border-gray-200 rounded-lg p-6">
        <div className="flex justify-between items-center mb-6">
          <h1 className="text-2xl font-bold text-gray-900">Alerts</h1>

          {/* Filter Buttons */}
          <div className="flex space-x-2">
            {(['all', 'active', 'acknowledged'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`px-3 py-2 text-sm font-medium rounded-md capitalize ${
                  filter === f
                    ? 'bg-blue-600 text-white'
                    : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        {/* Alerts List */}
        <div className="space-y-4">
          {alerts.map((alert) => (
            <div
              key={alert.alert_id}
              className={`border rounded-lg p-4 ${getSeverityColor(alert.severity)} ${
                alert.acknowledged ? 'opacity-60' : ''
              }`}
            >
              <div className="flex items-start justify-between">
                <div className="flex-1">
                  <div className="flex items-center space-x-3 mb-2">
                    <span className="text-sm font-medium text-gray-900">
                      Gauge: {alert.gauge_id}
                    </span>
                    <span className={`px-2 py-1 text-xs rounded-full font-medium ${getSeverityColor(alert.severity)}`}>
                      {alert.severity}
                    </span>
                    <span className="px-2 py-1 text-xs rounded-full bg-gray-100 text-gray-700">
                      {alert.type?.replace(/_/g, ' ')}
                    </span>
                    {alert.acknowledged && (
                      <span className="px-2 py-1 text-xs rounded-full bg-green-100 text-green-700">
                        acknowledged
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-gray-700 mb-2">{alert.message}</p>
                  <p className="text-xs text-gray-500">
                    {new Date(alert.created_at).toLocaleString()}
                  </p>
                </div>

                <div className="ml-4 flex space-x-2">
                  {canAcknowledge && !alert.acknowledged && (
                    <button
                      onClick={() => handleAcknowledge(alert.alert_id)}
                      className="px-3 py-1 text-sm font-medium text-white bg-green-600 rounded-md hover:bg-green-700"
                    >
                      Acknowledge
                    </button>
                  )}
                  {user?.role === 'admin' && (
                    <button
                      onClick={() => handleDelete(alert.alert_id)}
                      className="px-3 py-1 text-sm font-medium text-white bg-red-600 rounded-md hover:bg-red-700"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        {alerts.length === 0 && (
          <div className="text-center py-12">
            <p className="text-gray-500">
              {filter === 'active'
                ? 'No active alerts'
                : filter === 'acknowledged'
                ? 'No acknowledged alerts'
                : 'No alerts found'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default Alerts;
